import { serve } from "@hono/node-server"
import { execFile } from "node:child_process"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { parseSchema } from "@powcket/schema/validate"
import { expect, onTestFinished, test, vi } from "vitest"
import { openDatabase } from "../src/db/open.ts"
import { buildSite } from "../src/site/build.ts"
import { formatProblem } from "../src/site/problems.ts"
import { contentFromStore } from "../src/site/sources.ts"
import { schema } from "../../../examples/simple-site/powcket.schema.ts"
import { openContentApp } from "./access.ts"

vi.setConfig({ testTimeout: 60_000 })
const example = fileURLToPath(new URL("../../../examples/simple-site/", import.meta.url))

test("the example website is seeded through the SDK and builds with --strict", async () => {
  const app = await openContentApp(openDatabase(":memory:"), schema)
  const server = serve({ fetch: app.app.fetch, port: 0, hostname: "127.0.0.1" })
  await new Promise((resolve) => server.once("listening", resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const seed = () => promisify(execFile)(process.execPath, ["seed.ts"], { cwd: example, env: { ...process.env, POWCKET_URL: url, POWCKET_TOKEN: app.tokens.write } })
  expect((await seed()).stdout).toContain("Published the home page")
  expect((await seed()).stdout).toContain("Skipped the home page, it exists")

  const folder = await mkdtemp(join(tmpdir(), "powcket-example-"))
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 10 }))
  const content = contentFromStore({ store: app.store, schema: parseSchema(schema), stage: "published", filesBase: "https://cms.example.com", storage: app.files.storage })
  const result = await buildSite({ siteDir: join(example, "site"), out: join(folder, "dist"), strict: true, content })
  expect(result.warnings.map(formatProblem)).toEqual([])
  const files = (await readdir(join(folder, "dist"), { recursive: true })).map((path) => path.replaceAll("\\", "/"))
  expect(files).toEqual(expect.arrayContaining(["index.html", "about/index.html", "news/index.html", "news/repair-days/index.html", "2026/03/workshop/index.html", "404.html"]))
  const home = await readFile(join(folder, "dist/index.html"), "utf8")
  expect(home).toContain("<h1>Lamps made by hand</h1>")
  expect(home).toContain('"@type":"Organization"')
  expect(home.match(/class="card"/g)).toHaveLength(2)
  expect(await readFile(join(folder, "dist/about/index.html"), "utf8")).toContain("<h1>About Lantern &amp; Co</h1>")
})
