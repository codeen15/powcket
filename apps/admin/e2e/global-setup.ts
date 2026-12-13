import { execSync, spawn } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PORT, REPO, SCHEMA } from "./support.ts"

/**
 * Builds the admin, then runs `powcket dev` with the test schema and a new SQLite file. The join link it prints goes to
 * the tests in POWCKET_JOIN_URL. The returned function stops the server and removes its files.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  execSync("pnpm --filter admin build", { cwd: REPO, stdio: "inherit" })

  const dir = mkdtempSync(join(tmpdir(), "powcket-e2e-"))
  const database = join(dir, "data.db")
  const server = spawn(
    process.execPath,
    ["packages/server/src/bin.ts", "dev", "--schema", SCHEMA, "--database", database, "--port", String(PORT)],
    { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] },
  )
  const stop = async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = new Promise((resolve) => server.once("exit", resolve))
      server.kill("SIGINT")
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
      if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL")
    }
    rmSync(dir, { recursive: true, force: true })
  }

  let output = ""
  const joinUrl = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`powcket dev printed no join link in time:\n${output}`)), 30_000)
    const read = (chunk: Buffer) => {
      output += chunk.toString()
      // The link ends its line, so a link cut off at the end of a chunk isn't taken.
      const link = /(https?:\/\/\S+\/admin\/join\?code=\S+)\s/.exec(output)?.[1]
      if (link) {
        clearTimeout(timer)
        resolve(link)
      }
    }
    server.stdout.on("data", read)
    server.stderr.on("data", read)
    server.once("exit", (code) => {
      clearTimeout(timer)
      reject(new Error(`powcket dev stopped with code ${code}:\n${output}`))
    })
  })

  try {
    process.env.POWCKET_JOIN_URL = await joinUrl
  } catch (error) {
    await stop()
    throw error
  }
  process.env.POWCKET_E2E_DIR = dir
  process.env.POWCKET_E2E_DATABASE = database
  return stop
}
