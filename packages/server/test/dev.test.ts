import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { runCli } from "../src/cli.ts"
import { loadSchemaFile } from "../src/schema-file/file.ts"
import { replaceSchema, STARTER_FILE } from "../src/schema-file/write.ts"
import { tokenFor } from "./access.ts"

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
