import { chmod, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { runCli } from "../src/cli.ts"
import { openDatabase } from "../src/db/open.ts"
import { applySchema } from "../src/migrate/apply.ts"
import { loadSchemaFile } from "../src/schema-file/file.ts"
import { replaceSchema, STARTER_FILE } from "../src/schema-file/write.ts"
import { PASSWORD, tokenFor } from "./access.ts"

vi.setConfig({ testTimeout: 20_000 })

const title = { id: "f_title", type: "text" } as const
const age = { id: "f_age", type: "number" } as const
const posts = (fields: SchemaDef["collections"][string]["fields"]): SchemaDef => ({
  collections: { posts: { id: "c_posts", fields } },
})
const source = (schema: SchemaDef) => replaceSchema(STARTER_FILE, schema)

let folder: string
let schemaPath: string
let token: string
const running: { stop(): Promise<number> }[] = []
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "powcket-"))
  schemaPath = join(folder, "powcket.schema.ts")
})
afterEach(async () => {
  for (const dev of running.splice(0)) await dev.stop()
  await rm(folder, { recursive: true })
})

/** Starts `powcket dev` in the test folder. `interactive` lets the test answer questions. */
function startDev({ interactive = false } = {}) {
  const stop = new AbortController()
  let output = ""
  let seen = 0
  let wake = () => {}
  const write = (text: string) => {
    output += `${text}\n`
    wake()
  }
  /** Waits for a message that came after the last one waited for. */
  const waitFor = async (pattern: RegExp): Promise<string> => {
    for (;;) {
      const match = pattern.exec(output.slice(seen))
      if (match) {
        seen += match.index + match[0].length
        return match[0]
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`No ${pattern} in:\n${output.slice(seen)}`)), 8000)
        wake = () => (clearTimeout(timer), resolve())
      })
    }
  }
  let answer: (yes: boolean) => void = () => {}
  const confirm = (question: string, signal: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      answer = resolve
      signal.addEventListener("abort", () => {
        write("question cancelled")
        resolve(false)
      })
      write(question)
    })
  const io = { out: write, error: write, signal: stop.signal, ...(interactive ? { confirm } : {}) }
  const args = ["dev", "--schema", schemaPath, "--database", join(folder, "data", "data.db"), "--port", "0"]
  const exit = runCli(args, io)
  const dev = {
    waitFor,
    answer: (yes: boolean) => answer(yes),
    exit,
    ready: async () => {
      const url = await waitFor(/http:\/\/127\.0\.0\.1:\d+/)
      token = await tokenFor(join(folder, "data", "data.db"))
      return url
    },
    output: () => output,
    stop: () => {
      stop.abort()
      return exit
    },
  }
  running.push(dev)
  return dev
}

async function call(url: string, method: string, path: string, body?: object) {
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}` }
  const response = await fetch(`${url}/api/content/${path}`, { method, headers, ...(body && { body: JSON.stringify(body) }) })
  return { status: response.status, data: ((await response.json()) as any).data }
}
const drafts = async (url: string) => (await call(url, "POST", "posts/query", { stage: "draft" })).data

test("starts in an empty folder and creates a schema file", async () => {
  const dev = startDev()
  await dev.waitFor(/Created .*powcket\.schema\.ts/)
  const url = await dev.ready()
  expect(await readFile(schemaPath, "utf8")).toBe(STARTER_FILE)
  expect((await fetch(`${url}/api/health`)).status).toBe(200)
  await dev.waitFor(/Open this link to create the owner account:\n  http\S+\/admin\/join\?code=(\w{5}-){3}\w{5}\nOr enter this code: (\w{5}-){3}\w{5}\n/)
})

test("adds missing ids to the file, at the start and later", async () => {
  const text = `// mine\n${STARTER_FILE.replace("{}", '{ posts: { fields: { title: { type: "text" } } } }')}`
  await writeFile(schemaPath, text)
  const dev = startDev()
  await dev.waitFor(/ids.*collections\.posts, collections\.posts\.fields\.title/)
  const url = await dev.ready()
  const first = await loadSchemaFile(schemaPath)
  expect(first.missingIds).toEqual([])
  expect(first.text.startsWith("// mine\n")).toBe(true)

  await writeFile(schemaPath, first.text.replace("fields: {", 'fields: { age: { type: "number" },'))
  await dev.waitFor(/ids.*collections\.posts\.fields\.age/)
  await dev.waitFor(/Add field "age" to "posts"/)
  expect((await loadSchemaFile(schemaPath)).missingIds).toEqual([])
  expect((await call(url, "POST", "posts", { age: 3 })).status).toBe(201)
})

test("a saved change is served without a restart, and content is kept", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev()
  const url = await dev.ready()
  await call(url, "POST", "posts", { title: "Hi" })
  await writeFile(schemaPath, source(posts({ headline: title, age })))
  await dev.waitFor(/Rename field "title" to "headline"[\s\S]*Add field "age"/)
  expect(await drafts(url)).toMatchObject([{ headline: "Hi", age: null }])
})

test("a half-typed file keeps the last schema, and recovers when fixed", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev()
  const url = await dev.ready()
  await writeFile(schemaPath, source(posts({ title })).replace('type: "text"', "type: "))
  await dev.waitFor(/powcket\.schema\.ts:\d+:\d+: .*[\s\S]*previous schema/)
  expect((await call(url, "POST", "posts", { title: "Hi" })).status).toBe(201)
  await writeFile(schemaPath, source(posts({ title })).replace('"text"', '"words"'))
  await dev.waitFor(/collections\.posts\.fields\.title[\s\S]*previous schema/)
  await writeFile(schemaPath, source(posts({ title, age })))
  await dev.waitFor(/Add field "age"/)
  expect((await call(url, "POST", "posts", { age: 1 })).status).toBe(201)
})

test("asks before deleting content: no keeps it, yes deletes it", async () => {
  await writeFile(schemaPath, source(posts({ title, age })))
  const dev = startDev({ interactive: true })
  const url = await dev.ready()
  await call(url, "POST", "posts", { title: "Hi", age: 3 })

  await writeFile(schemaPath, source(posts({ title })))
  await dev.waitFor(/fields\.age: will be deleted \(1 entry\)[\s\S]*Delete this content\?/)
  dev.answer(false)
  await dev.waitFor(/Nothing was deleted/)
  expect(await drafts(url)).toMatchObject([{ title: "Hi", age: 3 }])

  await writeFile(schemaPath, source(posts({ age })))
  await dev.waitFor(/fields\.title: will be deleted \(1 entry\)[\s\S]*Delete this content\?/)
  dev.answer(true)
  await dev.waitFor(/Delete field "title"/)
  expect((await drafts(url))[0]).not.toHaveProperty("title")
  expect(await drafts(url)).toMatchObject([{ age: 3 }])
})

test("a newer save replaces an open question", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev({ interactive: true })
  const url = await dev.ready()
  await call(url, "POST", "posts", { title: "Hi" })
  await writeFile(schemaPath, source(posts({})))
  await dev.waitFor(/Delete this content\?/)
  await writeFile(schemaPath, source(posts({ title, age })))
  await dev.waitFor(/question cancelled/)
  await dev.waitFor(/Add field "age"/)
  expect(await drafts(url)).toMatchObject([{ title: "Hi", age: null }])
})

test("without a terminal it refuses to delete content", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev()
  const url = await dev.ready()
  await call(url, "POST", "posts", { title: "Hi" })
  await writeFile(schemaPath, source(posts({})))
  await dev.waitFor(/powcket apply --allow-destructive/)
  expect(await drafts(url)).toMatchObject([{ title: "Hi" }])
})

test("starting asks too, and exits if the answer is no", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const first = startDev()
  await call(await first.ready(), "POST", "posts", { title: "Hi" })
  await first.stop()

  await writeFile(schemaPath, source(posts({})))
  expect(await startDev().exit).toBe(1)
  const second = startDev({ interactive: true })
  await second.waitFor(/Delete this content\?/)
  second.answer(false)
  expect(await second.exit).toBe(1)
  const third = startDev({ interactive: true })
  await third.waitFor(/Delete this content\?/)
  third.answer(true)
  expect((await drafts(await third.ready()))[0]).not.toHaveProperty("title")
})

test("a file replaced by a rename is noticed", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev()
  await dev.ready()
  await writeFile(join(folder, "new.tmp"), source(posts({ title, age })))
  await rename(join(folder, "new.tmp"), schemaPath)
  await dev.waitFor(/Add field "age"/)
})

test("stops cleanly, even with a question open, and releases everything", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev({ interactive: true })
  const url = await dev.ready()
  await call(url, "POST", "posts", { title: "Hi" })
  await writeFile(schemaPath, source(posts({})))
  await dev.waitFor(/Delete this content\?/)
  expect(await dev.stop()).toBe(0)
  await expect(fetch(`${url}/api/health`)).rejects.toThrow()
  await rm(join(folder, "data"), { recursive: true }) // fails on Windows while the database is open
})

test("reminds to pull when the database has live edits the file doesn't include", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  await startDev().stop()
  const db = openDatabase(join(folder, "data", "data.db"))
  await applySchema(db, posts({ title, age }), { source: "live" }).finally(() => db.close())

  const dev = startDev()
  await dev.ready()
  expect(dev.output()).toContain(
    `This database has schema edits made in the admin that ${schemaPath} doesn't include. The server uses them. Run powcket pull to bring them into your code.`,
  )
})

/** Logs in as the owner with the setup code `dev` printed, and calls the schema routes like the builder does. */
async function builder(dev: ReturnType<typeof startDev>, url: string) {
  const code = /Or enter this code: ((?:\w{5}-){3}\w{5})/.exec(dev.output())![1]
  const account = { code, email: "owner@example.com", name: "Owner", password: PASSWORD }
  const send = async (method: string, path: string, body?: object, cookie = "") => {
    const headers = { "content-type": "application/json", origin: url, cookie }
    return fetch(`${url}/api/${path}`, { method, headers, ...(body && { body: JSON.stringify(body) }) })
  }
  const cookie = (await send("POST", "auth/join", account)).headers.get("set-cookie")!.split(";")[0]!
  const call = async (method: string, path: string, body?: object) => {
    const response = await send(method, path, body, cookie)
    return { status: response.status, body: (await response.json()) as any }
  }
  const state = async () => (await call("GET", "schema/state")).body.data
  return {
    state,
    save: async (schema: SchemaDef, base?: string | null) =>
      call("PUT", "schema", { schema, base: base ?? (await state()).revision, allowDestructive: false, losses: [] }),
  }
}

test("a builder save writes the schema file and is applied once", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev()
  const url = await dev.ready()
  const admin = await builder(dev, url)
  const before = dev.output().length

  expect(await admin.save(posts({ title, age: { type: "number" } } as any))).toMatchObject({
    status: 200,
    body: { data: { changes: ['Add field "age" to "posts"'] } },
  })
  const saved = await loadSchemaFile(schemaPath)
  expect(saved.missingIds).toEqual([])
  expect(saved.schema.collections.posts!.fields.age).toEqual({ id: expect.stringMatching(/^f_/), type: "number" })
  expect((await call(url, "POST", "posts", { age: 3 })).status).toBe(201)
  expect((await admin.state()).schema).toEqual(saved.schema)

  await new Promise((resolve) => setTimeout(resolve, 500)) // longer than the watcher waits for a save to settle
  expect(dev.output().slice(before)).toBe("")
})

const UNAPPLIED = "powcket.schema.ts has changes that haven't been applied yet. Answer the question in the terminal or fix the file, then try again."

test("a builder save refuses while the file has a hand edit that isn't valid", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev()
  const admin = await builder(dev, await dev.ready())
  const broken = source(posts({ title })).replace('"text"', '"words"')
  await writeFile(schemaPath, broken)
  await dev.waitFor(/previous schema/)
  expect(await admin.save(posts({ title, age }))).toMatchObject({
    status: 409,
    body: { error: { code: "file_changed", message: UNAPPLIED } },
  })
  expect(await readFile(schemaPath, "utf8")).toBe(broken)
})

test("a builder save refuses while a hand edit waits for confirmation, and after it was declined", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev({ interactive: true })
  const url = await dev.ready()
  const admin = await builder(dev, url)
  await call(url, "POST", "posts", { title: "Hi" })
  await writeFile(schemaPath, source(posts({})))
  await dev.waitFor(/Delete this content\?/)
  const refused = { status: 409, body: { error: { code: "file_changed", message: UNAPPLIED } } }
  expect(await admin.save(posts({ title, age }))).toMatchObject(refused)
  dev.answer(false)
  await dev.waitFor(/Nothing was deleted/)
  expect(await admin.save(posts({ title, age }))).toMatchObject(refused)
  expect(await drafts(url)).toMatchObject([{ title: "Hi" }])
  expect(await readFile(schemaPath, "utf8")).toBe(source(posts({})))
})

test("text outside defineSchema survives a builder save", async () => {
  const [head, tail] = ["// Our content\n", "\n// The end\n"]
  await writeFile(schemaPath, head + source(posts({ title })) + tail)
  const dev = startDev()
  const admin = await builder(dev, await dev.ready())
  expect((await admin.save(posts({ title, age }))).status).toBe(200)
  expect(await readFile(schemaPath, "utf8")).toBe(head + source(posts({ title, age })) + tail)
})

test("state in dev has no lock and names the file", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev()
  const admin = await builder(dev, await dev.ready())
  expect(await admin.state()).toMatchObject({ mode: "dev", lock: null, file: schemaPath, schema: posts({ title }) })
})

test.skipIf(process.getuid?.() === 0)("a file that can't be written after a builder save says the database has the change", async () => {
  await writeFile(schemaPath, source(posts({ title })))
  const dev = startDev()
  const url = await dev.ready()
  const admin = await builder(dev, url)
  await chmod(schemaPath, 0o444)
  const { status, body } = await admin.save(posts({ title, age }))
  expect(status).toBe(409)
  expect(body.error.message).toContain(schemaPath)
  expect(body.error.message).toContain("The database already has the change")
  expect(await readFile(schemaPath, "utf8")).toBe(source(posts({ title })))
  expect((await call(url, "POST", "posts", { age: 3 })).status).toBe(201)
})
