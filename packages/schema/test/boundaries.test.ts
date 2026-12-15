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
  expect(globSync(`${name}/src/**/*.ts`, { cwd: packages }).length).toBeGreaterThan(0)
  // dist/ is what installs run. It exists once the package is built, as the packing test does.
  const files = globSync([`${name}/src/**/*.ts`, `${name}/dist/**/*.js`, `${name}/dist/**/*.d.ts`], { cwd: packages })
  for (const file of files) {
    const text = readIfStillThere(file.replaceAll("\\", "/"))
    if (text === undefined) continue
    const imports = [...text.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((m) => m[1]!)
    expect([file, imports.filter((from) => /^powcket($|\/)|\/server\//.test(from))]).toEqual([file, []])
  }
})

test.each(["next-site", "simple-site"])("the example website %s is MIT, so it never uses the AGPL server or admin", (name) => {
  const site = `../examples/${name}`
  expect(manifest(site).license).toBe("MIT")
  expect(read(`${site}/LICENSE`)).toContain("MIT License")
  expect(Object.keys(manifest(site).dependencies ?? {})).not.toContain("powcket")
  // Its own tests may use the repository's test helpers. What a copy of the site runs may not.
  // By their path from here: a pattern starting with "**" never matches the "../" in front.
  const exclude = ["node_modules", ".next", "test", "e2e"].map((folder) => `${site}/${folder}`)
  const files = globSync(`${site}/**/*.{ts,tsx,js}`, { cwd: packages, exclude })
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    const imports = [...read(file).matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((m) => m[1]!)
    expect([file, imports.filter((from) => /^powcket($|\/)|\/server\/|\/apps\//.test(from))]).toEqual([file, []])
  }
})

/** Reads a file, or gives undefined if it went away: the packing test may be rebuilding dist/ at the same time. */
function readIfStillThere(path: string): string | undefined {
  try {
    return read(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
}

test("@powcket/schema/slug imports nothing, so the admin can use it without the parser and zod", async () => {
  expect(manifest("schema").exports["./slug"]).toBe("./src/slug.ts")
  expect(read("schema/src/slug.ts")).not.toMatch(/\b(?:from|import)\s*\(?\s*"/)
  const [{ slugify }, validate] = await Promise.all([import("@powcket/schema/slug"), import("@powcket/schema/validate")])
  expect(validate.slugify).toBe(slugify)
  expect(slugify("Hello, World")).toBe("hello-world")
})
