// Packs the three published packages into one folder, as `pnpm pack` would for publishing: each package's
// `prepack` builds it, and `publishConfig` points the packed entries at `dist/`.
//
//   node scripts/pack.ts <outDir>
//
// prints the three tarball paths, one per line.
import { exec, execFile } from "node:child_process"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const PACKAGES = { schema: "packages/schema", sdk: "packages/sdk", server: "packages/server" }
const ROOT = new URL("../", import.meta.url)

/** Runs `pnpm` in `cwd`. On Windows pnpm is a `.cmd` file, which only starts through a shell. */
async function pnpm(cwd: string, args: string[]): Promise<string> {
  const options = { cwd, maxBuffer: 64 * 1024 * 1024 }
  try {
    const { stdout } =
      process.platform === "win32"
        ? await promisify(exec)(`pnpm ${args.map((arg) => `"${arg}"`).join(" ")}`, options)
        : await promisify(execFile)("pnpm", args, options)
    return stdout
  } catch (error) {
    const { stdout = "", stderr = "" } = error as { stdout?: string; stderr?: string }
    throw new Error(`pnpm ${args.join(" ")} failed in ${cwd}\n${stdout}${stderr}`, { cause: error })
  }
}

async function pack(dir: string, outDir: string): Promise<string> {
  const stdout = await pnpm(fileURLToPath(new URL(dir, ROOT)), ["pack", "--json", "--pack-destination", outDir])
  // The build's own output comes first; the result is the JSON object that starts on the last line reading `{`.
  const start = stdout.search(/^\{$(?![\s\S]*^\{$)/m)
  return JSON.parse(stdout.slice(start)).filename
}

/** Packs `@powcket/schema`, `@powcket/sdk` and `powcket` into `outDir` and returns each tarball's path. */
export async function packAll(outDir: string): Promise<{ schema: string; sdk: string; server: string }> {
  const destination = resolve(outDir)
  mkdirSync(destination, { recursive: true })
  const [schema, sdk, server] = await Promise.all(Object.values(PACKAGES).map((dir) => pack(dir, destination)))
  return { schema: schema!, sdk: sdk!, server: server! }
}

if (import.meta.main) {
  const outDir = process.argv[2]
  if (!outDir) {
    console.error("Usage: node scripts/pack.ts <outDir>")
    process.exit(2)
  }
  const tarballs = await packAll(outDir)
  console.log(Object.values(tarballs).join("\n"))
}
