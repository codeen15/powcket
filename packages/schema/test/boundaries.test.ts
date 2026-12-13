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

test("@powcket/schema/slug imports nothing, so the admin can use it without the parser and zod", async () => {
  expect(manifest("schema").exports["./slug"]).toBe("./src/slug.ts")
  expect(read("schema/src/slug.ts")).not.toMatch(/\b(?:from|import)\s*\(?\s*"/)
  const [{ slugify }, validate] = await Promise.all([import("@powcket/schema/slug"), import("@powcket/schema/validate")])
  expect(validate.slugify).toBe(slugify)
  expect(slugify("Hello, World")).toBe("hello-world")
})
