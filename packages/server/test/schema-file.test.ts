import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema, SchemaError } from "@powcket/schema/validate"
import { afterEach, beforeEach, expect, test } from "vitest"
import { loadSchemaFile, saveSchemaFile } from "../src/schema-file/file.ts"
import { readSchemaSource, SchemaFileError } from "../src/schema-file/read.ts"
import { fillMissingIds, formatSchema, replaceSchema, STARTER_FILE } from "../src/schema-file/write.ts"

let folder: string
beforeEach(async () => void (folder = await mkdtemp(join(tmpdir(), "powcket-"))))
afterEach(() => rm(folder, { recursive: true }))

const inFile = (literal: string) => `import { defineSchema } from "@powcket/schema"
export const schema = defineSchema(${literal})
export type Schema = typeof schema
`
const read = (text: string) => readSchemaSource(text).schema

const example = inFile(`{
  collections: {
    posts: {
      id: "c_x81k",
      previewUrl: "http://localhost:3000/posts/{slug}",
      fields: {
        title: { id: "f_a8k2", type: "text", required: true },
        slug: { id: "f_p03d", type: "slug", from: "title" },
        author: { id: "f_77qz", type: "relation", to: "authors" },
      },
    },
  },
  singletons: {},
}`)

test("reads the spec's example file", () => {
  expect(read(example)).toEqual({
    collections: {
      posts: {
        id: "c_x81k",
        previewUrl: "http://localhost:3000/posts/{slug}",
        fields: {
          title: { id: "f_a8k2", type: "text", required: true },
          slug: { id: "f_p03d", type: "slug", from: "title" },
          author: { id: "f_77qz", type: "relation", to: "authors" },
        },
      },
    },
    singletons: {},
  })
})

test("accepts comments, trailing commas, other quotes, quoted keys and escapes", () => {
  const literal = `
    /* before */ {
    // a note about 'quotes
    'a': 'it\\'s', "b-c": \`two
lines\`, $d: ["x", 'y',], /* } */ e: true, f: false, g: null, h: -1.5e2,
    i: "\\u00e9\\x41\\u{1F389}\\n",
  }, `
  expect(read(inFile(literal))).toEqual({
    a: "it's",
    "b-c": "two\nlines",
    $d: ["x", "y"],
    e: true,
    f: false,
    g: null,
    h: -150,
    i: "éA🎉\n",
  })
})

test("ignores defineSchema in comments, strings and longer names", () => {
  const text = `// defineSchema({ a: 1 })
const s = "defineSchema({ b: 1 })"
/* defineSchema( */ function myDefineSchema() {} my.defineSchema({ c: 1 })
${inFile("{ d: 1 }")}`
  expect(read(text)).toEqual({ d: 1 })
})

test.each([
  ["a function call", "{\n  posts: makePosts()\n}", "3:10"],
  ["a spread", "{\n  ...shared\n}", "3:3"],
  ["a template with a value", "{\n  a: `x${b}`\n}", "3:6"],
  ["a repeated key", "{\n  a: 1,\n  a: 2\n}", "4:3"],
  ["__proto__", '{\n  "__proto__": {}\n}', "3:3"],
  ["a shorthand", "{\n  posts\n}", "4:1"],
  ["a cast", "{ a: 1 } as const", "2:45"],
])("rejects %s, saying where", (_name, literal, position) => {
  expect(() => read(inFile(literal))).toThrow(SchemaFileError)
  expect(() => read(inFile(literal))).toThrow(new RegExp(`^${position}: `))
})

test.each([
  ["nothing to read", "export const schema = {}"],
  ["two schemas", inFile("{}") + inFile("{}")],
  ["an unclosed object", "defineSchema({ a: {"],
  ["an unclosed string", 'defineSchema({ a: "x\n" })'],
  ["an unclosed comment", "defineSchema({ /* a: 1 })"],
  ["an empty file", ""],
])("rejects %s", (_name, text) => {
  expect(() => read(text)).toThrow(SchemaFileError)
})

test("formats in the documented style", () => {
  const schema: SchemaDef = {
    pulledRevision: "r_abcd",
    collections: {
      posts: {
        icon: "newspaper",
        id: "c_posts",
        fields: {
          title: { type: "text", id: "f_title", required: undefined },
          kind: { id: "f_kind", type: "select", options: ["a", "b"] },
          long: { id: "f_long", type: "select", options: ["a".repeat(30), "b".repeat(30), "c".repeat(30)] },
        },
      },
      empty: { id: "c_empty", fields: {} },
    },
    singletons: {},
  }
  expect(formatSchema(schema)).toBe(`{
  pulledRevision: "r_abcd",
  collections: {
    posts: {
      id: "c_posts",
      icon: "newspaper",
      fields: {
        title: { id: "f_title", type: "text" },
        kind: { id: "f_kind", type: "select", options: ["a", "b"] },
        long: {
          id: "f_long",
          type: "select",
          options: [
            "${"a".repeat(30)}",
            "${"b".repeat(30)}",
            "${"c".repeat(30)}",
          ],
        },
      },
    },
    empty: {
      id: "c_empty",
      fields: {},
    },
  },
  singletons: {},
}`)
  expect(replaceSchema(example, read(example) as SchemaDef)).toBe(example)
})

test("reading formatted text gives the same schema back", () => {
  const schema: any = {
    collections: {
      "odd key": { fields: {}, previewUrl: "a\"b\\c\n'd' ${e} `f` é🎉  // g" },
      id: { fields: {} },
    },
  }
  expect(read(inFile(formatSchema(schema)))).toEqual(schema)
})

test("rewriting keeps everything outside the schema", () => {
  const before = "// My schema\r\nimport x from 'y'\r\nexport const s = defineSchema("
  const after = ") // the end\r\nexport const extra = { a: defineThing() }\r\n"
  const text = `${before}{ collections: {} }${after}`
  const result = replaceSchema(text, { collections: { posts: { id: "c_posts", fields: {} } } })
  expect(result.startsWith(before)).toBe(true)
  expect(result.endsWith(after)).toBe(true)
  expect(result.replaceAll("\r\n", "")).not.toContain("\n")
  expect(read(result)).toEqual({ collections: { posts: { id: "c_posts", fields: {} } } })
})

test("fills missing ids and leaves others alone", () => {
  const schema: SchemaDef = {
    collections: { posts: { fields: { title: { type: "text" }, slug: { id: "f_slug", type: "slug" } } } },
    singletons: { site: { id: "s_site", fields: {} } },
    blocks: { hero: { fields: { heading: { type: "text" } } } },
  }
  const before = structuredClone(schema)
  const { schema: filled, added } = fillMissingIds(schema)
  expect(schema).toEqual(before)
  expect(added).toEqual(["collections.posts", "collections.posts.fields.title", "blocks.hero", "blocks.hero.fields.heading"])
  expect(filled.collections.posts!.id).toMatch(/^c_[a-z0-9]{6}$/)
  expect(filled.collections.posts!.fields.slug!.id).toBe("f_slug")
  expect(filled.singletons!.site!.id).toBe("s_site")
  parseSchema(filled)
  expect(fillMissingIds(filled)).toEqual({ schema: filled, added: [] })
})

test("loads a file, filling ids in memory only", async () => {
  const path = join(folder, "powcket.schema.ts")
  const text = inFile('{ collections: { posts: { fields: { title: { type: "text" } } } } }')
  await writeFile(path, text)
  const file = await loadSchemaFile(path)
  expect(file.missingIds).toEqual(["collections.posts", "collections.posts.fields.title"])
  expect(await readFile(path, "utf8")).toBe(text)
  const saved = await saveSchemaFile(file, file.schema)
  expect(saved).toMatchObject({ schema: file.schema, missingIds: [] })
  expect(await loadSchemaFile(path)).toEqual(saved)
})

test("saving refuses when the file changed in the meantime, and leaves it alone", async () => {
  const path = join(folder, "powcket.schema.ts")
  await writeFile(path, STARTER_FILE)
  const file = await loadSchemaFile(path)
  const edited = `// my edit\n${STARTER_FILE}`
  await writeFile(path, edited)
  await expect(saveSchemaFile(file, { collections: {} })).rejects.toThrow(/changed/)
  expect(await readFile(path, "utf8")).toBe(edited)
})

test("reading a file never runs it", async () => {
  const path = join(folder, "powcket.schema.ts")
  await writeFile(path, `throw new Error("ran")\n${STARTER_FILE}`)
  expect((await loadSchemaFile(path)).schema).toEqual({ collections: {} })
})

test("problems name the file and the place", async () => {
  const path = join(folder, "powcket.schema.ts")
  await expect(loadSchemaFile(path)).rejects.toThrow(SchemaFileError)
  await expect(loadSchemaFile(path)).rejects.toThrow(path)
  await writeFile(path, inFile("{\n  a: b\n}"))
  await expect(loadSchemaFile(path)).rejects.toThrow(`${path}:3:6: `)
  for (const literal of ["{}", "[]", '{ collections: { posts: 5 } }', '{ collections: { posts: { fields: null } } }']) {
    await writeFile(path, inFile(literal))
    await expect(loadSchemaFile(path)).rejects.toThrow(SchemaError)
  }
})

test("checks the pulled revision marker", () => {
  expect(() => parseSchema({ pulledRevision: "r_ab12cd", collections: {} })).not.toThrow()
  expect(() => parseSchema({ pulledRevision: "latest", collections: {} })).toThrow(/pulledRevision/)
})
