import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { onTestFinished } from "vitest"
import type { Source, SourceQuery } from "../src/site/content.ts"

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

export type Content = { collections?: Record<string, Record<string, unknown>[]>; singletons?: Record<string, Record<string, unknown> | null> }

/** Content from plain objects. Filters only compare top-level fields for equality. Includes are already in the objects. */
export function fakeSource(content: Content, asked: { collection: string; query: SourceQuery }[] = []): Source {
  return {
    async find(collection, query) {
      asked.push({ collection, query })
      const where = (query.where ?? {}) as Record<string, unknown>
      const all = (content.collections?.[collection] ?? []).filter((entry) => Object.entries(where).every(([key, value]) => entry[key] === value))
      return all.slice(query.offset, query.offset + query.limit).map((entry) => structuredClone(entry)) as never
    },
    async singleton(name) {
      return (structuredClone(content.singletons?.[name] ?? null) as never) ?? null
    },
  }
}
