import { execFile } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer, type RequestListener } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { runCli } from "../src/cli.ts"
import { createStore } from "../src/content/store.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
import { applySchema } from "../src/migrate/apply.ts"
import { loadSchemaFile } from "../src/schema-file/file.ts"
import { replaceSchema, STARTER_FILE } from "../src/schema-file/write.ts"
import { PASSWORD, tokenFor } from "./access.ts"
import { dump } from "./databases.ts"

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version as string

const base: SchemaDef = {
  collections: {
    posts: {
      id: "c_posts",
      fields: { title: { id: "f_title", type: "text" }, note: { id: "f_note", type: "text" } },
    },
  },
}
const edited = (edit: (fields: any) => void): SchemaDef => {
  const schema: any = structuredClone(base)
  edit(schema.collections.posts.fields)
  return schema
}
const withoutTitle = edited((fields) => delete fields.title)
const withLive = edited((fields) => (fields.live = { id: "f_live", type: "text" }))
const withLocal = edited((fields) => (fields.local = { id: "f_local", type: "text" }))

let folder: string
let schemaPath: string
let database: string
const running: { stop(): Promise<number> }[] = []
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "powcket-"))
  schemaPath = join(folder, "powcket.schema.ts")
  database = join(folder, "data", "data.db")
  await writeSchema(base)
})
afterEach(async () => {
  for (const server of running.splice(0)) await server.stop()
  vi.unstubAllEnvs()
  await rm(folder, { recursive: true })
})

const writeSchema = (schema: SchemaDef) => writeFile(schemaPath, replaceSchema(STARTER_FILE, schema))

async function cli(...args: string[]) {
  const [command = "", ...rest] = args
  return raw(command, "--schema", schemaPath, "--database", database, ...rest)
}
async function raw(...args: string[]) {
  let output = ""
  let out = "" // only what goes to standard output
  const error = (text: string) => void (output += `${text}\n`)
  const write = (text: string) => {
    error(text)
    out += `${text}\n`
  }
  const code = await runCli(args, { out: write, error, signal: new AbortController().signal })
  return { code, output, out }
}
async function withDb<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const db = openDatabase(database)
  try {
    return await work(db)
  } finally {
    await db.close()
  }
}
const liveEdit = (schema: SchemaDef) => withDb((db) => applySchema(db, schema, { source: "live" }))
const addPost = () => withDb((db) => createStore(db, parseSchema(base)).create("posts", { title: "Hi" }))

test("check lists changes and losses, and leaves the database as it was", async () => {
  expect(await cli("apply")).toMatchObject({ code: 0, output: expect.stringContaining('Add collection "posts"') })
  await addPost()
  const before = await withDb(dump)
  expect(await cli("check")).toMatchObject({ code: 0, output: expect.stringContaining("No changes") })
  await writeSchema(withLocal)
  expect(await cli("check")).toMatchObject({ code: 0, output: expect.stringContaining('Add field "local" to "posts"') })
  await writeSchema(withoutTitle)
  const { code, output } = await cli("check")
  expect(code).toBe(1)
  expect(output).toContain('Delete field "title" from "posts"')
  expect(output).toContain("collections.posts.fields.title: will be deleted (1 entry)")
  expect(await withDb(dump)).toEqual(before)
})

test("check on a missing database says it's empty, and doesn't create it", async () => {
  const { code, output } = await cli("check")
  expect(code).toBe(0)
  expect(output).toMatch(/no database .* yet/i)
  expect(output).toContain('Add collection "posts"')
  expect(existsSync(join(folder, "data"))).toBe(false)
})

test("apply refuses to delete content, then does it with --allow-destructive", async () => {
  await cli("apply")
  await addPost()
  await writeSchema(withoutTitle)
  const before = await withDb(dump)
  const refused = await cli("apply")
  expect(refused.code).toBe(1)
  expect(refused.output).toContain("collections.posts.fields.title: will be deleted (1 entry)")
  expect(refused.output).toContain("Nothing was changed")
  expect(refused.output).toContain("--allow-destructive")
  expect(await withDb(dump)).toEqual(before)
  const done = await cli("apply", "--allow-destructive")
  expect(done.code).toBe(0)
  expect(done.output).toContain("Deleted content\n  collections.posts.fields.title (1 entry)")
  expect(done.output).not.toMatch(/would|will be/)
  expect((await cli("check")).output).toContain("No changes")
})

test("a live edit is guarded, pulled and deployed", async () => {
  await cli("apply")
  await liveEdit(withLive)
  await writeSchema(withLocal)
  for (const command of ["check", "apply", "start"]) {
    const { code, output } = await cli(command)
    expect(code).toBe(1)
    expect(output).toContain(`schema edits that ${schemaPath} doesn't include`)
    expect(output).toContain("powcket pull")
    expect(output).toContain("Nothing was changed")
  }
  expect(await cli("pull")).toMatchObject({ code: 0, output: expect.stringContaining('Add field "live" to "posts"') })
  expect(await readFile(schemaPath, "utf8")).toMatch(/defineSchema\({\n {2}pulledRevision: "r_[a-z0-9]{12}",\n/)
  const pulled = await loadSchemaFile(schemaPath)
  expect(Object.keys(pulled.schema.collections.posts!.fields)).toEqual(["title", "note", "local", "live"])
  expect((await cli("check")).code).toBe(0)
  expect((await cli("apply")).code).toBe(0)
  expect(await cli("pull")).toMatchObject({ code: 0, output: expect.stringContaining("Nothing to pull") })
})

test("pull shows conflicts and leaves the file alone, and --prefer settles them", async () => {
  await cli("apply")
  await liveEdit(withoutTitle)
  await writeSchema(edited((fields) => (fields.title.required = true)))
  const before = await readFile(schemaPath, "utf8")
  const { code, output } = await cli("pull")
  expect(code).toBe(1)
  expect(output).toContain("collections.posts.fields.title")
  expect(output).toMatch(/live: +deleted/)
  expect(output).toMatch(/local: +.*"required":true/)
  expect(await readFile(schemaPath, "utf8")).toBe(before)
  expect((await cli("pull", "--prefer", "live")).code).toBe(0)
  expect((await loadSchemaFile(schemaPath)).schema.collections.posts!.fields).not.toHaveProperty("title")
})

test("pull on a mistyped path reports it, and doesn't create a database", async () => {
  const { code, output } = await cli("pull")
  expect(code).toBe(1)
  expect(output).toMatch(/no database/i)
  expect(existsSync(join(folder, "data"))).toBe(false)
})

test("problems with the schema file each give one clear message", async () => {
  const commands = ["check", "apply", "pull", "start"]
  const expectAll = async (message: string) => {
    for (const command of commands) {
      const { code, output } = await cli(command)
      expect([command, code]).toEqual([command, 1])
      expect(output).toContain(message)
      expect(output).not.toMatch(/^ +at /m)
    }
  }
  const before = STARTER_FILE.replace("collections: {}", "collections: { posts: { fields: {} } }")
  await writeFile(schemaPath, before)
  await expectAll("powcket dev")
  expect(await readFile(schemaPath, "utf8")).toBe(before)
  await writeFile(schemaPath, STARTER_FILE.replace("{}", "{"))
  await expectAll(`${schemaPath}:4:17: `)
  await writeFile(schemaPath, STARTER_FILE.replace("{}", '{ Posts: { id: "c_posts", fields: {} } }'))
  await expectAll("collections.Posts")
  await rm(schemaPath)
  await expectAll(`There is no schema file at ${schemaPath}`)
  expect(existsSync(join(folder, "data"))).toBe(false)
})

/** Runs `powcket start` until the test is over. */
async function startCli(...more: string[]) {
  const stop = new AbortController()
  let output = ""
  let found = () => {}
  const started = new Promise<void>((resolve) => (found = resolve))
  const write = (text: string) => {
    output += `${text}\n`
    if (/running at/.test(output)) setImmediate(found) // everything about the start is printed at once
  }
  const args = ["start", "--schema", schemaPath, "--database", database, "--port", "0", ...more]
  const exit = runCli(args, { out: write, error: write, signal: stop.signal })
  const server = {
    stop: () => {
      stop.abort()
      return exit
    },
    output: () => output,
    url: "",
  }
  running.push(server)
  await Promise.race([started, exit])
  server.url = /running at (\S+)/.exec(output)?.[1] ?? ""
  return server
}

test("start applies the schema and serves until stopped", async () => {
  const { url, stop } = await startCli()
  const headers = { authorization: `Bearer ${await tokenFor(database, "read")}` }
  expect((await fetch(`${url}/api/content/posts`, { headers })).status).toBe(200)

  const busy = await cli("start", "--port", new URL(url).port)
  expect(busy).toMatchObject({ code: 1, output: expect.stringMatching(/Port \d+ is already in use/) })
  expect(await stop()).toBe(0)
  await expect(fetch(`${url}/api/health`)).rejects.toThrow()
})

const SETUP = /Open this link to create the owner account:\n  (\S+)\/admin\/join\?code=((?:\w{5}-){3}\w{5})\nOr enter this code: \2\n/

test("start reminds to pull when behind live edits", async () => {
  await cli("apply")
  await liveEdit(withLive)
  const { url, output } = await startCli()
  expect(output()).toContain(
    `This database has schema edits made in the admin that ${schemaPath} doesn't include. The server uses them. Run powcket pull to bring them into your code.`,
  )
  const headers = { authorization: `Bearer ${await tokenFor(database, "read")}` }
  const { data } = await (await fetch(`${url}/api/schema`, { headers })).json()
  expect(Object.keys(data.collections.posts.fields)).toEqual(["title", "note", "live"])
})

test("start prints a setup code until there is an owner", async () => {
  const first = await startCli()
  const code = SETUP.exec(first.output())![2]
  await first.stop()
  const second = await startCli()
  expect(SETUP.exec(second.output())![2]).not.toBe(code)
  // Codes from earlier starts keep working, because several servers can share a database.
  const body = JSON.stringify({ code, email: "ann@example.com", name: "Ann", password: PASSWORD })
  const init = { method: "POST", headers: { "content-type": "application/json" }, body }
  expect((await fetch(`${second.url}/api/auth/join`, init)).status).toBe(201)
  await second.stop()
  expect((await startCli()).output()).not.toMatch(/code|owner/)
})

test("the setup link points at the public address, or else the server's own", async () => {
  const plain = await startCli()
  expect(SETUP.exec(plain.output())![1]).toBe(plain.url)
  const proxied = await startCli("--public-url", "https://cms.example.com/")
  expect(SETUP.exec(proxied.output())![1]).toBe("https://cms.example.com")
})

test("warns when listening beyond this computer without https", async () => {
  const warning = `Passwords and tokens can be read along the way without HTTPS. Put powcket behind an HTTPS proxy and set --public-url.`
  const outputOf = async (...args: string[]) => {
    const server = await startCli(...args)
    await server.stop()
    return server.output()
  }
  expect(await outputOf("--host", "0.0.0.0")).toContain(warning)
  expect(await outputOf("--host", "0.0.0.0", "--public-url", "http://cms.example.com")).toContain(warning)
  const safe = await outputOf("--host", "0.0.0.0", "--public-url", "https://cms.example.com/", "--trust-proxy")
  expect(safe).not.toContain(warning)
  expect(safe).not.toContain("--trust-proxy")
  const shared = await outputOf("--public-url", "https://cms.example.com")
  expect(shared).toMatch(/one visitor can block logging in for everyone.*--trust-proxy/)
  expect(safe).toContain("running at https://cms.example.com\n")
  for (const args of [[], ["--host", "localhost"]]) expect(await outputOf(...args)).not.toContain(warning)
})

test("options win over the environment", async () => {
  vi.stubEnv("POWCKET_PUBLIC_URL", "https://env.example.com")
  expect((await startCli()).url).toBe("https://env.example.com")
  expect((await startCli("--public-url", "https://option.example.com")).url).toBe("https://option.example.com")
  vi.stubEnv("POWCKET_PUBLIC_URL", "nonsense")
  expect(await cli("start")).toMatchObject({ code: 2, output: expect.stringContaining("--public-url") })
  expect((await cli("check")).code).toBe(0) // doesn't use it
  vi.stubEnv("POWCKET_PUBLIC_URL", "")
  vi.stubEnv("POWCKET_HOST", "0.0.0.0")
  expect((await startCli()).url).toContain("//0.0.0.0:")
  expect((await startCli("--host", "127.0.0.1")).url).toContain("//127.0.0.1:")
})

test("start keeps files where it is told, and says where", async () => {
  const uploadTo = async (url: string, size: number) => {
    const headers = { authorization: `Bearer ${await tokenFor(database)}` }
    return (await fetch(`${url}/api/files?name=a.txt`, { method: "POST", headers, body: new Uint8Array(size) })).status
  }
  const plain = await startCli()
  expect(plain.output()).toContain(`  Files     ${join(folder, "data", "files")}\n`)
  expect(await uploadTo(plain.url, 1024 * 1024 + 1)).toBe(201)
  await plain.stop()

  const told = await startCli("--files", join(folder, "media"), "--max-upload", "1")
  expect(told.output()).toContain(`  Files     ${join(folder, "media", "files")}\n`)
  expect([await uploadTo(told.url, 1024 * 1024 + 1), await uploadTo(told.url, 3)]).toEqual([413, 201])
  expect(existsSync(join(folder, "media", "files"))).toBe(true)
  await told.stop()

  vi.stubEnv("POWCKET_FILES", join(folder, "env"))
  vi.stubEnv("POWCKET_MAX_UPLOAD", "2")
  const env = await startCli()
  expect(env.output()).toContain(join(folder, "env", "files"))
  expect(await uploadTo(env.url, 2 * 1024 * 1024 + 1)).toBe(413)
  vi.stubEnv("POWCKET_MAX_UPLOAD", "lots")
  expect(await cli("start")).toMatchObject({ code: 2, output: expect.stringContaining("--max-upload") })
  expect((await cli("check")).code).toBe(0) // doesn't use it
})

test("start says why files can't be stored, and runs", async () => {
  await writeFile(join(folder, "taken"), "a file")
  const { url, output } = await startCli("--files", join(folder, "taken"))
  expect(output()).toContain("Files can't be stored: ")
  expect((await fetch(`${url}/api/health`)).status).toBe(200)
})

test("start refuses S3 without its keys, naming what is missing", async () => {
  for (const name of ["AWS_REGION", "AWS_ENDPOINT_URL_S3", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]) vi.stubEnv(name, "")
  expect(await cli("start", "--files", "s3://my-files")).toMatchObject({ code: 1, output: expect.stringContaining("AWS_REGION") })
})

test("with --trust-proxy or POWCKET_TRUST_PROXY=1 visitors behind a proxy are counted apart", async () => {
  const refusals = async (url: string) => {
    const statuses: number[] = []
    for (let n = 0; n < 11; n++) {
      const headers = { "content-type": "application/json", "x-forwarded-for": `203.0.113.${n}` }
      const body = JSON.stringify({ email: "ann@example.com" }) // counts as a try, without hashing a password
      statuses.push((await fetch(`${url}/api/auth/login`, { method: "POST", headers, body })).status)
    }
    return statuses.filter((status) => status === 429).length
  }
  expect(await refusals((await startCli()).url)).toBe(1)
  expect(await refusals((await startCli("--trust-proxy")).url)).toBe(0)
  for (const value of ["1", "true"]) {
    vi.stubEnv("POWCKET_TRUST_PROXY", value)
    expect(await refusals((await startCli()).url)).toBe(0)
  }
  vi.stubEnv("POWCKET_TRUST_PROXY", "yes please")
  expect(await cli("start")).toMatchObject({ code: 2, output: expect.stringContaining("POWCKET_TRUST_PROXY") })
})

test("a token made on the command line works over HTTP until it is removed", async () => {
  const { url } = await startCli()
  const { code, out } = await cli("token", "create", "My site", "--scope", "write")
  expect(code).toBe(0)
  const call = async (method: string, path: string, body?: string) => {
    const headers = { "content-type": "application/json", authorization: `Bearer ${out.trim()}` }
    return (await fetch(`${url}/api/${path}`, { method, headers, ...(body && { body }) })).status
  }
  expect(await call("POST", "content/posts", "{}")).toBe(201)
  const id = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec((await cli("token", "list")).out)![0]
  expect((await cli("token", "remove", id)).code).toBe(0)
  expect(await call("GET", "content/posts")).toBe(401)
  expect(await cli("token", "remove", id)).toMatchObject({ code: 1, output: expect.stringMatching(/no token with this id/) })
})

test("token create prints nothing but the token to standard output", async () => {
  await cli("apply")
  const { code, out, output } = await cli("token", "create", "site")
  expect(code).toBe(0)
  expect(out).toMatch(/^powcket_[\w-]{43}\n$/)
  expect(output).toMatch(/"site".*published content/)
  expect(await cli("token", "create", " ")).toMatchObject({ code: 1, out: "", output: expect.stringContaining("1 to 100") })
})

test("token list never shows a token", async () => {
  await cli("apply")
  expect((await cli("token", "list")).output).toMatch(/no tokens/i)
  const secret = (await cli("token", "create", "site", "--scope", "drafts")).out.trim()
  const { output } = await cli("token", "list")
  expect(output).toMatch(new RegExp(`site.*drafts.*${secret.slice(-4)}.*never`))
  expect(output).not.toContain(secret)
})

test("an owner who lost their password gets back in with an invite", async () => {
  const { url, output } = await startCli()
  let cookie = ""
  const call = async (method: string, path: string, body?: object) => {
    const headers = { "content-type": "application/json", origin: url, cookie }
    const response = await fetch(`${url}/api/${path}`, { method, headers, ...(body && { body: JSON.stringify(body) }) })
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie
    return { status: response.status, data: ((await response.json()) as any).data }
  }
  const account = { name: "Ann", password: PASSWORD }
  const first = await call("POST", "auth/join", { ...account, code: SETUP.exec(output())![2], email: "ann@example.com" })
  cookie = ""
  const invited = await cli("invite", "--role", "owner")
  expect(invited).toMatchObject({ code: 0, output: expect.stringMatching(/owner[\s\S]*7 days/) })
  const code = /(\w{5}-){3}\w{5}/.exec(invited.out)![0]
  expect(await call("POST", "auth/join", { ...account, code, email: "ann2@example.com" })).toMatchObject({
    status: 201,
    data: { role: "owner" },
  })
  expect((await call("DELETE", `users/${first.data.id}`)).status).toBe(200)
  expect((await call("GET", "users")).data).toMatchObject([{ email: "ann2@example.com" }])
  expect((await cli("invite")).output).toContain("editor")
})

test("invite prints a join link when it knows the address, and only the code otherwise", async () => {
  const CODE = /(?:\w{5}-){3}\w{5}/
  await cli("apply")
  const alone = await cli("invite")
  expect(alone.out).toMatch(new RegExp(`^${CODE.source}\n$`))
  expect(alone.output).not.toContain("/admin/join")

  const linked = await cli("invite", "--url", "https://cms.example.com/")
  const linkedCode = CODE.exec(linked.out)![0]
  expect(linked).toMatchObject({ code: 0, output: expect.stringMatching(/editor[\s\S]*7 days/) })
  expect(linked.out).toBe(`https://cms.example.com/admin/join?code=${linkedCode}\nOr enter this code: ${linkedCode}\n`)

  vi.stubEnv("POWCKET_PUBLIC_URL", "https://env.example.com")
  const fromEnv = await cli("invite", "--role", "owner")
  const envCode = CODE.exec(fromEnv.out)![0]
  expect(fromEnv.out).toBe(`https://env.example.com/admin/join?code=${envCode}\nOr enter this code: ${envCode}\n`)
  expect((await cli("invite", "--url", "http://localhost:4400")).out).toContain("http://localhost:4400/admin/join?code=")
  vi.stubEnv("POWCKET_PUBLIC_URL", "")
  expect((await cli("invite")).out).toMatch(new RegExp(`^${CODE.source}\n$`))
  expect(await cli("invite", "--url", "cms")).toMatchObject({ code: 2, output: expect.stringContaining("--url") })
})

test("a mistyped database path is reported, and nothing is created", async () => {
  for (const args of [["token", "create", "site"], ["token", "list"], ["token", "remove", "x"], ["invite"]])
    expect(await cli(...args)).toMatchObject({ code: 1, output: expect.stringMatching(/no database/i) })
  expect(existsSync(join(folder, "data"))).toBe(false)
})

test("token and invite need no schema file, and work before the server has ever started", async () => {
  await cli("apply")
  await rm(schemaPath)
  expect((await cli("token", "create", "site")).code).toBe(0)
  expect((await cli("invite")).code).toBe(0)
})

test("unknown scopes, roles and subcommands exit 2", async () => {
  for (const args of [
    ["token"],
    ["token", "make"],
    ["token", "create"],
    ["token", "create", "my", "site"],
    ["token", "create", "site", "--scope", "admin"],
    ["token", "list", "extra"],
    ["token", "list", "--scope", "read"],
    ["token", "remove"],
    ["token", "create", "site", "--role", "owner"],
    ["invite", "ann"],
    ["invite", "--role", "admin"],
    ["invite", "--scope", "read"],
  ]) {
    const { code, output } = await raw(...args)
    expect([args, code]).toEqual([args, 2])
    expect(output).toContain("powcket --help")
  }
})

test("pulling by address gives the same file as pulling from the database", async () => {
  await cli("apply")
  await liveEdit(withLive)
  await writeSchema(withLocal)
  const before = await readFile(schemaPath, "utf8")
  expect((await cli("pull")).code).toBe(0)
  const expected = await readFile(schemaPath, "utf8")
  expect(expected).not.toBe(before)

  const { url } = await startCli() // the pulled file includes the live edit, so it starts
  vi.stubEnv("POWCKET_TOKEN", `${await tokenFor(database, "drafts")}\n`)
  vi.stubEnv("DATABASE_URL", join(folder, "other.db")) // ignored
  await writeFile(schemaPath, before)
  const pulled = await raw("pull", "--schema", schemaPath, "--url", `${url}/`)
  expect(pulled).toMatchObject({ code: 0, output: expect.stringContaining('Add field "live" to "posts"') })
  expect(await readFile(schemaPath, "utf8")).toBe(expected)
  expect((await raw("pull", "--schema", schemaPath, "--url", url)).output).toContain("Nothing to pull")
})

test("types writes a file that loads, and updates it later", async () => {
  await writeSchema({ ...withLive, pulledRevision: "r_abcd1234" })
  const { url } = await startCli()
  vi.stubEnv("POWCKET_TOKEN", await tokenFor(database, "read"))
  const path = join(folder, "cms.ts")
  const types = () => raw("types", "--schema", path, "--url", url)
  expect(await types()).toMatchObject({ code: 0, output: expect.stringContaining(path) })
  const text = await readFile(path, "utf8")
  expect(text.split("\n")[0]).toBe("// Written by `powcket types`. Changes here are overwritten.")
  expect((await loadSchemaFile(path)).schema).toEqual(withLive) // without the marker, which is only for pulling
  await writeFile(path, text.replace("title", "older").replaceAll("\n", "\r\n"))
  expect((await types()).code).toBe(0)
  expect(await readFile(path, "utf8")).toBe(text)
})

test("types leaves a file it didn't write alone", async () => {
  const { url } = await startCli()
  vi.stubEnv("POWCKET_TOKEN", await tokenFor(database, "read"))
  const before = await readFile(schemaPath, "utf8")
  const { code, output } = await raw("types", "--schema", schemaPath, "--url", url)
  expect(code).toBe(1)
  expect(output).toContain(`${schemaPath} wasn't written by \`powcket types\``)
  expect(await readFile(schemaPath, "utf8")).toBe(before)
})

/** A web server that isn't powcket. */
async function serveFake(answer: RequestListener): Promise<string> {
  const server = createServer(answer)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  running.push({
    stop: () => new Promise((resolve) => (server.close(() => resolve(0)), server.closeAllConnections())),
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

test("each problem with the address or token gives one clear message", async () => {
  const { url } = await startCli()
  const read = await tokenFor(database, "read")
  const path = join(folder, "cms.ts")
  const expectProblem = async (command: "pull" | "types", address: string, token: string, message: RegExp) => {
    vi.stubEnv("POWCKET_TOKEN", token)
    const { code, output } = await raw(command, "--schema", command === "pull" ? schemaPath : path, "--url", address)
    expect([command, address, code, output]).toEqual([command, address, 1, expect.stringMatching(message)])
    if (token) expect(output).not.toContain(token)
    expect(output).not.toMatch(/^ +at |bug/m)
  }
  const before = await readFile(schemaPath, "utf8")
  await expectProblem("pull", url, "", /POWCKET_TOKEN.*"drafts"/s)
  await expectProblem("types", url, "", /POWCKET_TOKEN.*"read"/s)
  for (const command of ["pull", "types"] as const) {
    await expectProblem(command, url, "powcket_wrong", /didn't accept the token/)
    await expectProblem(command, url, "two\nlines", /POWCKET_TOKEN/)
    await expectProblem(command, "http://127.0.0.1:1", read, /Can't reach http:\/\/127\.0\.0\.1:1/)
    for (const [status, body] of [[200, "<h1>Hello</h1>"], [200, "null"], [200, '{"data":5}'], [404, "no"], [401, "no"], [502, "{}"]] as const) {
      const other = await serveFake((_request, response) => response.writeHead(status).end(body))
      await expectProblem(command, other, read, /wasn't from powcket|isn't valid/)
    }
    const received: unknown[] = []
    const target = await serveFake((request, response) => (received.push(request.headers), response.end("{}")))
    const moved = await serveFake((_request, response) => response.writeHead(307, { location: `${target}/api/schema` }).end())
    await expectProblem(command, moved, read, new RegExp(`redirects to ${target}`))
    expect(received).toEqual([])
  }
  await expectProblem("pull", url, read, /scope "drafts"/)
  expect(await readFile(schemaPath, "utf8")).toBe(before)
  expect(existsSync(path)).toBe(false)
  vi.stubEnv("POWCKET_TOKEN", read)
  expect((await raw("types", "--schema", path, "--url", url)).code).toBe(0) // a read token is enough for this
})

test("text from another server can't send the terminal control characters", async () => {
  vi.stubEnv("POWCKET_TOKEN", "powcket_x")
  const message = "no\u001b]0;pwned\u0007 \u009b2J\u001b[2Jway\r"
  const other = await serveFake((_request, response) => response.writeHead(400).end(JSON.stringify({ error: { code: "invalid", message } })))
  const { code, output } = await raw("types", "--schema", join(folder, "cms.ts"), "--url", other)
  expect(code).toBe(1)
  expect(output).toBe(`${other} refused this: no]0;pwned 2J[2Jway\n`)
})

test("an answer that isn't a valid schema is never written", async () => {
  vi.stubEnv("POWCKET_TOKEN", "powcket_x")
  const path = join(folder, "cms.ts")
  const before = await readFile(schemaPath, "utf8")
  const schemas = [
    {},
    { collections: { 'x"]; process.exit()//': { id: "c_xx", fields: {} } } },
    { collections: {}, extra: 1 },
    { ...base, pulledRevision: "r_x*/" },
  ]
  for (const schema of schemas) {
    const revision = { id: "r_abcd1234", seq: 1, source: "live", schema, createdAt: "" }
    const url = await serveFake((request, response) =>
      response.end(JSON.stringify({ data: request.url === "/api/schema" ? schema : [revision] })),
    )
    for (const args of [["types", "--schema", path], ["pull", "--schema", schemaPath]])
      expect(await raw(...args, "--url", url)).toMatchObject({ code: 1, output: expect.stringMatching(/isn't valid/) })
  }
  for (const revision of [{ id: "r_*/", source: "live", schema: base }, { id: "r_abcd1234", source: "other", schema: base }, null]) {
    const url = await serveFake((_request, response) => response.end(JSON.stringify({ data: [revision] })))
    expect(await raw("pull", "--schema", schemaPath, "--url", url)).toMatchObject({ code: 1 })
  }
  expect(existsSync(path)).toBe(false)
  expect(await readFile(schemaPath, "utf8")).toBe(before)
})

test("help, version and mistakes", async () => {
  for (const args of [[], ["--help"], ["check", "--help"], ["help"]])
    expect(await raw(...args)).toMatchObject({ code: 0, output: expect.stringContaining("powcket check") })
  expect(await raw("--version")).toMatchObject({ code: 0, output: `${VERSION}\n` })
  for (const args of [
    ["deploy"],
    ["check", "--force"],
    ["check", "extra"],
    ["check", "--port", "1"],
    ["start", "--port", "http"],
    ["start", "--port", "70000"],
    ["start", "--public-url", "cms.example.com"],
    ["start", "--public-url", "https://example.com/cms"],
    ["check", "--host", "0.0.0.0"],
    ["check", "--files", "media"],
    ["start", "--max-upload", "0"],
    ["start", "--max-upload", "5001"],
    ["start", "--max-upload", "1.5"],
    ["types"],
    ["types", "--url", "cms.example.com"],
    ["types", "--url", "https://ann:secret@cms.example.com"],
    ["pull", "--url", "ftp://cms.example.com"],
    ["pull", "--url", "https://cms.example.com", "--database", "data.db"],
    ["pull", "--prefer", "mine"],
    ["apply", "--schema"],
  ]) {
    const { code, output } = await raw(...args)
    expect([args, code]).toEqual([args, 2])
    expect(output).toContain("powcket --help")
  }
})

test("messages never contain the database address", async () => {
  for (const address of ["postgres://user:secret@127.0.0.1:1/x", "postgres://user:secret@[bad/x", "mysql://user:secret@host/x"])
    for (const command of ["check", "apply", "pull", "start", "invite"]) {
      const { code, output } = await raw(command, "--schema", schemaPath, "--database", address)
      expect([address, code]).toEqual([address, 1])
      expect(output).toMatch(/database/i)
      expect(output).not.toContain("secret")
      expect(output).not.toMatch(/^ +at /m)
    }
})

test("a file that isn't a database is reported", async () => {
  await writeFile(join(folder, "notes.txt"), "just some text ".repeat(100))
  database = join(folder, "notes.txt")
  for (const command of ["check", "apply", "pull", "start", "invite"])
    expect(await cli(command)).toMatchObject({ code: 1, output: expect.stringMatching(/not a database/) })
})

test("the command runs under plain node", async () => {
  const bin = join(import.meta.dirname, "..", "src", "bin.ts")
  const result = await new Promise((resolve) =>
    execFile("node", [bin, "check", "--schema", schemaPath, "--database", database], (error, stdout) =>
      resolve([error?.code ?? 0, stdout]),
    ),
  )
  expect(result).toEqual([0, expect.stringContaining('Add collection "posts"')])
})
