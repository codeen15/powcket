import { execFile } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { afterEach, beforeEach, expect, it } from "vitest"
import { checkVersion, readManifests } from "../../../scripts/check-version.ts"

const ROOT = new URL("../../../", import.meta.url)
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8")
// The release's version is whatever the server package says. Bumping it is a release's work, not this file's.
const VERSION = JSON.parse(read("packages/server/package.json")).version as string
const NEXT = VERSION.replace(/\d+$/, (patch) => String(Number(patch) + 1))

let folder: string
beforeEach(() => {
  // A copy of the three manifests, so a test can change a version without touching the repository.
  folder = mkdtempSync(join(tmpdir(), "powcket-release-"))
  for (const name of ["schema", "sdk", "server"]) {
    mkdirSync(join(folder, "packages", name), { recursive: true })
    cpSync(new URL(`packages/${name}/package.json`, ROOT), join(folder, "packages", name, "package.json"))
  }
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const copy = () => readManifests(pathToFileURL(`${folder}/`))
function setVersion(name: string, version: string) {
  const path = join(folder, "packages", name, "package.json")
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), version }))
}

it("accepts the tag that is v plus the shared version", () => {
  // All three packages share one version.
  expect(copy().map((manifest) => manifest.version)).toEqual([VERSION, VERSION, VERSION])
  expect(checkVersion(`v${VERSION}`, copy())).toEqual([])
})

it("rejects another version and a tag without the v", () => {
  const [other] = checkVersion(`v${NEXT}`, copy())
  expect(other).toContain("@powcket/schema")
  expect(checkVersion(`v${NEXT}`, copy())).toHaveLength(3)
  expect(checkVersion(VERSION, copy())).toEqual([expect.stringContaining("must be")])
})

it("names the package whose version differs", () => {
  setVersion("sdk", NEXT)
  const problems = checkVersion(`v${VERSION}`, copy())
  expect(problems).toHaveLength(1)
  expect(problems[0]).toContain("@powcket/sdk")
  expect(problems[0]).toContain(NEXT)
})

it("fails on the command line for a wrong tag, and passes for the repository's own version", async () => {
  const script = fileURLToPath(new URL("scripts/check-version.ts", ROOT))
  const run = (tag: string) => promisify(execFile)(process.execPath, [script, tag])
  const version = readManifests()[0]!.version
  await expect(run(`v${version}`)).resolves.toMatchObject({ stdout: expect.stringContaining(`v${version}`) })
  await expect(run("v0.0.0-wrong")).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("@powcket/schema") })
})

it("publishes only from a v tag push, after the version check and every CI job", () => {
  const workflow = read(".github/workflows/release.yml")
  // The triggers are everything between `on:` and the next top-level key.
  const triggers = /^on:\n((?:[ \t]+.*\n|\n)*)/m.exec(workflow)![1]!
  expect(triggers.trim().split("\n").map((line) => line.trim())).toEqual(["push:", 'tags: ["v*"]'])
  expect(/^  publish:\n(?:(?!^  \S)[\s\S])*/m.exec(workflow)![0]).toMatch(/^    needs: \[version, ci\]$/m)
  expect(workflow).toMatch(/^  ci:\n    uses: \.\/\.github\/workflows\/ci\.yml$/m)
})

it("publishes each package with provenance, schema before sdk before server", () => {
  const lines = read(".github/workflows/release.yml")
    .split("\n")
    .filter((line) => line.includes("npm publish"))
  expect(lines).toHaveLength(3)
  for (const line of lines) expect(line).toContain("--provenance")
  for (const line of lines) expect(line).toContain("--access public")
  expect(lines[0]).toContain("powcket-schema-")
  expect(lines[1]).toContain("powcket-sdk-")
  expect(lines[2]).toContain("powcket-[0-9]")
})

it("gives the jobs read-only access, and only the publish job the right to sign provenance", () => {
  const workflow = read(".github/workflows/release.yml")
  expect(workflow).toMatch(/^permissions:\n  contents: read\n/m)
  const publish = /^  publish:\n(?:(?!^  \S)[\s\S])*/m.exec(workflow)![0]
  expect(publish).toMatch(/^      id-token: write$/m)
  expect(workflow.replace(publish, "")).not.toContain("id-token")
})

it("lets the release workflow call the CI workflow", () => {
  expect(read(".github/workflows/ci.yml")).toMatch(/^on:\n(?:[ \t]+.*\n)*?  workflow_call:/m)
})
