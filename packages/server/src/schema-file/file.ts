import { readFile, writeFile } from "node:fs/promises"
import type { SchemaDef } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"
import { readSchemaSource, SchemaFileError } from "./read.ts"
import { fillMissingIds, replaceSchema } from "./write.ts"

export type SchemaFile = {
  path: string
  text: string
  /** Complete and valid. Ids the file lacks are filled in here, but not in the file. */
  schema: SchemaDef
  missingIds: string[]
}

/** Reads and checks a schema file. Throws a SchemaFileError or SchemaError describing any problem. */
export async function loadSchemaFile(path: string): Promise<SchemaFile> {
  return parseSchemaFile(path, await readSchemaText(path))
}

/** Writes a new schema into the file, unless someone else changed the file since it was loaded. */
export async function saveSchemaFile(file: SchemaFile, schema: SchemaDef): Promise<SchemaFile> {
  if ((await readSchemaText(file.path)) !== file.text)
    throw new SchemaFileError(`${file.path} changed while powcket was updating it, so it was left alone. Try again.`)
  const text = replaceSchema(file.text, schema)
  await writeFile(file.path, text)
  return parseSchemaFile(file.path, text)
}

/** Reads the file's text without checking it. */
export async function readSchemaText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8")
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException
    throw new SchemaFileError(code === "ENOENT" ? `There is no schema file at ${path}` : `${path}: ${message}`)
  }
}

/** Checks text that was read from a schema file. Throws like `loadSchemaFile`. */
export function parseSchemaFile(path: string, text: string): SchemaFile {
  let source: unknown
  try {
    source = readSchemaSource(text).schema
  } catch (error) {
    if (!(error instanceof SchemaFileError)) throw error
    const separator = /^\d/.test(error.message) ? ":" : ": "
    throw new SchemaFileError(path + separator + error.message)
  }
  if (typeof source !== "object" || source === null || Array.isArray(source)) parseSchema(source) // throws
  const { schema, added } = fillMissingIds(source as SchemaDef)
  parseSchema(schema)
  return { path, text, schema, missingIds: added }
}
