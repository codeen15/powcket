import { execSync } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PORT, REPO, SCHEMA, serve } from "./support.ts"

/**
 * Builds the admin, then runs `powcket dev` on a copy of the test schema and a new SQLite file, so the builder tests
 * never change the committed schema. The join link it prints goes to the tests in POWCKET_JOIN_URL, and the copy's
 * path in POWCKET_E2E_SCHEMA. The returned function stops the server and removes its files.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  execSync("pnpm --filter admin build", { cwd: REPO, stdio: "inherit" })

  const dir = mkdtempSync(join(tmpdir(), "powcket-e2e-"))
  const schema = join(dir, "powcket.schema.ts")
  const database = join(dir, "data.db")
  copyFileSync(join(REPO, SCHEMA), schema)
  const remove = () => rmSync(dir, { recursive: true, force: true })

  let server
  try {
    server = await serve(["dev", "--schema", schema, "--database", database, "--port", String(PORT)])
  } catch (error) {
    remove()
    throw error
  }
  process.env.POWCKET_JOIN_URL = server.joinUrl
  process.env.POWCKET_E2E_DIR = dir
  process.env.POWCKET_E2E_DATABASE = database
  process.env.POWCKET_E2E_SCHEMA = schema
  return async () => {
    await server.stop()
    remove()
  }
}
