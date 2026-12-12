import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"
import { afterEach, beforeEach, expect, test } from "vitest"
import { runCli } from "../src/cli.ts"
import { createStore } from "../src/content/store.ts"
import { openDatabase, type Db } from "../src/db/open.ts"
import { applySchema } from "../src/migrate/apply.ts"
import { loadSchemaFile } from "../src/schema-file/file.ts"
import { replaceSchema, STARTER_FILE } from "../src/schema-file/write.ts"
import { tokenFor } from "./access.ts"
import { dump } from "./databases.ts"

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
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "powcket-"))
  schemaPath = join(folder, "powcket.schema.ts")
  database = join(folder, "data", "data.db")
  await writeSchema(base)
})
afterEach(() => rm(folder, { recursive: true }))

const writeSchema = (schema: SchemaDef) => writeFile(schemaPath, replaceSchema(STARTER_FILE, schema))

async function cli(...args: string[]) {
  const [command = "", ...rest] = args
  return raw(command, "--schema", schemaPath, "--database", database, ...rest)
}
async function raw(...args: string[]) {
  let output = ""
  const write = (text: string) => void (output += `${text}\n`)
  const code = await runCli(args, { out: write, error: write, signal: new AbortController().signal })
  return { code, output }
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

test("start applies the schema and serves until stopped", async () => {
  const stop = new AbortController()
  let found: (url: string) => void
  const started = new Promise<string>((resolve) => (found = resolve))
  const out = (text: string) => {
    const url = /http:\/\/\S+/.exec(text)
    if (url) found(url[0])
  }
  const args = ["start", "--schema", schemaPath, "--database", database, "--port", "0"]
  const exit = runCli(args, { out, error: out, signal: stop.signal })
  const url = await started
  const headers = { authorization: `Bearer ${await tokenFor(database, "read")}` }
  expect((await fetch(`${url}/api/content/posts`, { headers })).status).toBe(200)

  const busy = await cli("start", "--port", new URL(url).port)
  expect(busy).toMatchObject({ code: 1, output: expect.stringMatching(/Port \d+ is already in use/) })
  stop.abort()
  expect(await exit).toBe(0)
  await expect(fetch(`${url}/api/health`)).rejects.toThrow()
})

test("help, version and mistakes", async () => {
  for (const args of [[], ["--help"], ["check", "--help"], ["help"]])
    expect(await raw(...args)).toMatchObject({ code: 0, output: expect.stringContaining("powcket check") })
  expect(await raw("--version")).toEqual({ code: 0, output: "0.0.0\n" })
  for (const args of [
    ["deploy"],
    ["check", "--force"],
    ["check", "extra"],
    ["check", "--port", "1"],
    ["start", "--port", "http"],
    ["start", "--port", "70000"],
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
    for (const command of ["check", "apply", "pull", "start"]) {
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
  for (const command of ["check", "apply", "pull", "start"])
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
