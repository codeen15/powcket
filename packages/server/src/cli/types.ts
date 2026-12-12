import { readFile, writeFile } from "node:fs/promises"
import type { Io, Settings } from "../cli.ts"
import { parseSchemaFile } from "../schema-file/file.ts"
import { replaceSchema, STARTER_FILE } from "../schema-file/write.ts"
import { CliError, UsageError } from "./output.ts"
import { fetchSchema, tokenFromEnv } from "./remote.ts"

const MARK = "// Written by `powcket types`. Changes here are overwritten."

export async function types({ schemaPath, url }: Settings, io: Io): Promise<number> {
  if (url === undefined) throw new UsageError("Say which server to use, such as `--url https://cms.example.com`.")
  const token = tokenFromEnv("read")
  const existing = await readFile(schemaPath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
    return undefined
  })
  if (existing !== undefined && !existing.startsWith(MARK))
    throw new CliError(
      `${schemaPath} wasn't written by \`powcket types\`, so it was left alone. Choose another file with --schema.`,
    )

  // `pulledRevision` only means something in the file that is deployed.
  const { pulledRevision: _marker, ...schema } = await fetchSchema(url, token)
  const text = `${MARK}\n${replaceSchema(STARTER_FILE, schema)}`
  parseSchemaFile(schemaPath, text)
  await writeFile(schemaPath, text)
  io.out(`Wrote the schema of ${url} to ${schemaPath}.`)
  return 0
}
