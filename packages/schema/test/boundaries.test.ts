import { globSync, readFileSync } from "node:fs"
import { expect, test } from "vitest"

const packages = new URL("../../", import.meta.url)
const read = (path: string) => readFileSync(new URL(path, packages), "utf8")
const manifest = (name: string) => JSON.parse(read(`${name}/package.json`))

test("package licenses are as specified", () => {
  const licenses = Object.fromEntries(["schema", "sdk", "server"].map((name) => [name, manifest(name).license]))
  expect(licenses).toEqual({ schema: "MIT", sdk: "MIT", server: "AGPL-3.0-only" })
  expect(read("schema/LICENSE")).toContain("MIT License")
  expect(read("sdk/LICENSE")).toContain("MIT License")
  expect(read("server/LICENSE")).toContain("GNU AFFERO GENERAL PUBLIC LICENSE")
})

test.each(["schema", "sdk"])("%s is MIT, so it never uses the AGPL server", (name) => {
  const { dependencies = {}, peerDependencies = {} } = manifest(name)
  expect(Object.keys({ ...dependencies, ...peerDependencies })).not.toContain("powcket")
  const files = globSync(`${name}/src/**/*.ts`, { cwd: packages })
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    const imports = [...read(file.replaceAll("\\", "/")).matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((m) => m[1]!)
    expect([file, imports.filter((from) => /^powcket($|\/)|\/server\//.test(from))]).toEqual([file, []])
  }
})
