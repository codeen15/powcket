import { execFile } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { gunzipSync } from "node:zlib"
import { afterAll, beforeAll, expect, it } from "vitest"
import { packAll } from "../../../scripts/pack.ts"

// What the packages should say, from the repository. release.test.ts checks that all three share it.
const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version as string

type Tarball = { manifest: Record<string, any>; files: Map<string, Buffer> }

/** Reads a gzipped tarball as pnpm pack writes it: ustar entries, with pax headers for long names. */
function readTarball(path: string): Tarball {
  const data = gunzipSync(readFileSync(path))
  const files = new Map<string, Buffer>()
  const text = (start: number, length: number) => data.toString("utf8", start, start + length).replace(/\0.*$/s, "")
  let longName: string | undefined
  for (let offset = 0; offset + 512 <= data.length && data[offset] !== 0; ) {
    const size = Number.parseInt(text(offset + 124, 12).trim() || "0", 8)
    const type = text(offset + 156, 1)
    const prefix = text(offset + 345, 155)
    const name = longName ?? (prefix ? `${prefix}/${text(offset, 100)}` : text(offset, 100))
    const body = data.subarray(offset + 512, offset + 512 + size)
    longName = undefined
    if (type === "x") longName = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString("utf8"))?.[1]
    else if (type === "0" || type === "") files.set(name.replace(/^package\//, ""), body)
    offset += 512 + Math.ceil(size / 512) * 512
  }
  return { manifest: JSON.parse(files.get("package.json")!.toString("utf8")), files }
}

/** Every path a manifest gives Node or TypeScript to load. */
function entries(manifest: Record<string, any>): string[] {
  const walk = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(walk) : []
  return [manifest.exports, manifest.bin, manifest.main, manifest.types].flatMap(walk)
}

let folder: string
let unpacked: string | undefined
let tarballs: Record<"schema" | "sdk" | "server", Tarball>

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "powcket-pack-"))
  const paths = await packAll(folder)
  tarballs = { schema: readTarball(paths.schema), sdk: readTarball(paths.sdk), server: readTarball(paths.server) }
}, 300_000)

afterAll(() => {
  if (folder) rmSync(folder, { recursive: true, force: true })
  if (unpacked) rmSync(unpacked, { recursive: true, force: true })
})

const all = () => Object.values(tarballs)

it("points every entry at dist, never at .ts", () => {
  for (const { manifest, files } of all()) {
    const paths = entries(manifest)
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) {
      // A declaration file (.d.ts) is fine: Node never loads it, and TypeScript reads it from node_modules.
      expect(path, `${manifest.name}: ${path}`).not.toMatch(/(?<!\.d)\.ts$/)
      expect(path, `${manifest.name}: ${path}`).toMatch(/^\.\/dist\//)
      expect(files.has(path.slice(2)), `${manifest.name}: ${path} is in the tarball`).toBe(true)
    }
  }
  expect(tarballs.server.manifest.bin).toEqual({ powcket: "./dist/bin.js" })
  for (const { manifest } of all()) expect(manifest.types, manifest.name).toBe("./dist/index.d.ts")
})

it("ships only what installs need", () => {
  for (const { manifest, files } of all()) {
    const names = [...files.keys()]
    expect(names.filter((name) => /^(src|test)\//.test(name)), manifest.name).toEqual([])
    expect(names, manifest.name).toContain("LICENSE")
    expect(names, manifest.name).toContain("README.md")
    expect(names.some((name) => /^dist\/.*\.d\.ts$/.test(name)), manifest.name).toBe(true)
  }
  expect([...tarballs.server.files.keys()]).toContain("admin/index.html")
})

it("shares one version, with real versions for workspace packages", () => {
  expect(all().map(({ manifest }) => [manifest.name, manifest.version])).toEqual([
    ["@powcket/schema", VERSION],
    ["@powcket/sdk", VERSION],
    ["powcket", VERSION],
  ])
  expect(tarballs.server.manifest.dependencies["@powcket/schema"]).toBe(VERSION)
  expect(tarballs.sdk.manifest.dependencies["@powcket/schema"]).toBe(VERSION)
})

it("starts the CLI with node", () => {
  expect(tarballs.server.files.get("dist/bin.js")!.toString("utf8")).toMatch(/^#!\/usr\/bin\/env node\n/)
})

it("finds its own files from dist", async () => {
  // Unpacked inside the workspace's node_modules, so Node finds the dependencies there as it would after an install.
  // A junction from a temporary folder to them failed on the Windows runner, where installing for real works.
  const cache = fileURLToPath(new URL("../node_modules/.cache/", import.meta.url))
  mkdirSync(cache, { recursive: true })
  unpacked = mkdtempSync(join(cache, "powcket-pack-"))
  const root = join(unpacked, "server")
  for (const [name, body] of tarballs.server.files) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), body)
  }
  const lookups = [
    ["dist/cli.js", "../package.json", "package.json"],
    ["dist/api/app.js", "../../admin/", "admin/"],
  ]
  for (const [file, relative, expected] of lookups) {
    expect(tarballs.server.files.get(file!)!.toString("utf8")).toContain(`new URL("${relative}", import.meta.url)`)
    const resolved = fileURLToPath(new URL(relative!, pathToFileURL(join(root, file!))))
    expect(resolved).toBe(join(root, expected!))
  }
  expect(tarballs.server.files.has("admin/index.html")).toBe(true)

  // Run the compiled CLI with the workspace's dependencies standing in for an install.
  const { stdout } = await promisify(execFile)(process.execPath, [join(root, "dist/bin.js"), "--version"])
  expect(stdout.trim()).toBe(VERSION)
})
