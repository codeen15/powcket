import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { onTestFinished } from "vitest"

export const SITE_JSON = JSON.stringify({ name: "Test", url: "https://www.example.com" })

/**
 * Writes a website into a new temporary folder, removed after the test, and returns its `site` folder. Paths are
 * relative to it. A valid site.json is added unless one is given, or unless it is given as null.
 */
export async function writeSite(files: Record<string, string | null>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "powcket-site-"))
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 10 }))
  const site = join(folder, "site")
  const all: Record<string, string | null> = { "site.json": SITE_JSON, ...files }
  for (const [path, content] of Object.entries(all)) {
    if (content === null) continue
    await mkdir(dirname(join(site, path)), { recursive: true })
    await writeFile(join(site, path), content)
  }
  await mkdir(site, { recursive: true })
  return site
}
