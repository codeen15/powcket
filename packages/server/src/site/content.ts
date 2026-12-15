import type { EntryJson } from "../content/codec.ts"
import type { Include } from "./types.ts"

export type SourceQuery = { where?: unknown; orderBy?: Record<string, "asc" | "desc">; limit: number; offset: number; include: Include }

/** Where published content comes from: the database, or a running powcket. */
export interface Source {
  find(collection: string, query: SourceQuery): Promise<EntryJson[]>
  /** Null if it was never published. */
  singleton(name: string, include: Include): Promise<EntryJson | null>
}

export type ListRequest = Omit<SourceQuery, "limit"> & { collection: string; limit: number | undefined }

export interface Reader {
  /** Every matching entry, read 500 at a time. The same list is only asked for once. */
  list(request: ListRequest): Promise<EntryJson[]>
  singleton(name: string, include: Include): Promise<EntryJson | null>
}

const PAGE = 500

/** Reads lists in pages, and remembers what it read, so that a list shown on 200 pages is read once. */
export function createReader(source: Source): Reader {
  const lists = new Map<string, Promise<EntryJson[]>>()
  const singletons = new Map<string, Promise<EntryJson | null>>()
  let size = PAGE

  async function readAll({ collection, limit, offset, ...query }: ListRequest): Promise<EntryJson[]> {
    const entries: EntryJson[] = []
    for (;;) {
      const wanted = limit === undefined ? size : Math.min(size, limit - entries.length)
      if (wanted <= 0) return entries
      let page: EntryJson[]
      try {
        page = await source.find(collection, { ...query, limit: wanted, offset: offset + entries.length })
      } catch (error) {
        // The API refuses an answer that would include too many entries. Fewer at a time fit.
        if (!isTooLarge(error) || wanted === 1) throw error
        size = Math.max(1, Math.floor(wanted / 2))
        continue
      }
      entries.push(...page)
      if (page.length < wanted) return entries
    }
  }

  return {
    list(request) {
      const key = JSON.stringify(request)
      if (!lists.has(key)) lists.set(key, readAll(request))
      return lists.get(key)!
    },
    singleton(name, include) {
      const key = JSON.stringify([name, include])
      if (!singletons.has(key)) singletons.set(key, source.singleton(name, include))
      return singletons.get(key)!
    },
  }
}

function isTooLarge(error: unknown): boolean {
  const { code, issues } = (error ?? {}) as { code?: unknown; issues?: { path?: unknown }[] }
  return code === "bad_query" && Array.isArray(issues) && issues.some((issue) => issue.path === "include")
}
