import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseSchema } from "@powcket/schema/validate"
import { afterEach, beforeEach, expect, test } from "vitest"
import { runCli } from "../src/cli.ts"
import { buildSite } from "../src/site/build.ts"
import { formatProblem } from "../src/site/problems.ts"
import { STARTER_SITE } from "../src/site/starter.ts"
import { fakeSource } from "./site.ts"

let folder: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "powcket-init-"))
})
afterEach(() => rm(folder, { recursive: true, force: true, maxRetries: 10 }))

async function init(...words: string[]) {
  const out: string[] = []
  const error: string[] = []
  const code = await runCli(["site", ...words, "--schema", join(folder, "powcket.schema.ts")], {
    out: (text) => out.push(text),
    error: (text) => error.push(text),
    signal: new AbortController().signal,
  })
  return { code, out: out.join("\n"), error: error.join("\n") }
}

test("makes a website that builds without a problem or a warning", async () => {
  const { code, out } = await init("init")
  expect(code).toBe(0)
  expect(out).toContain("Restart `powcket dev`")
  const written = await readdir(join(folder, "site"), { recursive: true, withFileTypes: true })
  const paths = written.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(join(folder, "site").length + 1).replaceAll("\\", "/"))
  expect(paths.sort()).toEqual(Object.keys(STARTER_SITE).sort())
  expect(await readFile(join(folder, "site", "styles.css"), "utf8")).toMatch(/:root \{[\s\S]*--colour-[\s\S]*--font-[\s\S]*--space-/)

  const content = { schema: parseSchema({ collections: {} }), source: fakeSource({}), openFile: async () => null, close: async () => {} }
  const result = await buildSite({ siteDir: join(folder, "site"), out: join(folder, "dist"), strict: true, content })
  expect(result.warnings.map(formatProblem)).toEqual([])
  expect(result.pages).toBe(2)
})

test("an existing site folder is left alone", async () => {
  await mkdir(join(folder, "site"))
  await writeFile(join(folder, "site", "mine.html"), "mine")
  expect(await init("init")).toMatchObject({ code: 1, error: "There is already a site folder here, so nothing was written." })
  expect(await readdir(join(folder, "site"))).toEqual(["mine.html"])
})

test("only init", async () => {
  expect((await init()).code).toBe(2)
  expect((await init("make")).error).toContain("Use `powcket site init`")
})
