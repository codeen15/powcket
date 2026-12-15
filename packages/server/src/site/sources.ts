import type { MediaFile, Stage } from "@powcket/schema"
import { parseSchema, type ParsedSchema } from "@powcket/schema/validate"
import { ask, fetchSchema } from "../cli/remote.ts"
import { CliError } from "../cli/output.ts"
import type { EntryJson } from "../content/codec.ts"
import { createStore, type Store } from "../content/store.ts"
import { openExisting } from "../db/open.ts"
import { usableFilesUrl } from "../files/domain.ts"
import { openStorage, type Storage } from "../files/storage.ts"
import { latestRevision } from "../migrate/revisions.ts"
import type { Source, SourceQuery } from "./content.ts"

/** Where a website's content and content types come from. */
export type SiteContent = {
  schema: ParsedSchema
  source: Source
  /** The bytes of a file, for "files": "copy". Null if storage doesn't have it. */
  openFile(file: MediaFile): Promise<ReadableStream<Uint8Array> | null>
  close(): Promise<void>
}

/** What goes in front of files when nothing else can: an address that `isLocalFile` knows. */
const LOCAL = "http://127.0.0.1"

/** Leaves out what isn't set, because the API checks which keys a query has. */
const withoutEmpty = (query: SourceQuery) => Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined))

/** Published content from a store, as the server itself has it. */
export function contentFromStore(options: { store: Store; schema: ParsedSchema; stage: Stage; filesBase: string; storage: Storage }): SiteContent {
  const { store, schema, stage, filesBase, storage } = options
  return {
    schema,
    source: {
      find: (collection, query) => store.find(collection, { ...withoutEmpty(query), stage }, { filesBase }),
      singleton: (name, include) => store.getSingleton(name, { include, stage }, { filesBase }),
    },
    // A file's address ends with its key in storage: files/<id>/<name>.
    openFile: (file) => storage.get(`files/${file.id}/${decodeURIComponent(file.url.split("/").at(-1)!)}`),
    close: async () => {},
  }
}

/** Published content from a database, which is only read. */
export async function contentFromDatabase(settings: { databaseUrl: string; files: string | undefined; publicUrl: string | undefined }): Promise<SiteContent> {
  const db = openExisting(settings.databaseUrl)
  try {
    const revision = await latestRevision(db.kysely, db.kind)
    if (!revision) throw new CliError("This database has no content types yet. Run `powcket dev` first.")
    const schema = parseSchema(revision.schema)
    const storage = openStorage(settings.files, settings.databaseUrl)
    const filesBase = (await usableFilesUrl(db, settings.publicUrl)) ?? settings.publicUrl ?? LOCAL
    const content = contentFromStore({ store: createStore(db, schema), schema, stage: "published", filesBase, storage })
    return {
      ...content,
      async close() {
        await storage.close()
        await db.close()
      },
    }
  } catch (error) {
    await db.close()
    throw error
  }
}

/** Published content from a running powcket, with a token that can read. */
export async function contentFromServer(url: string, token: string): Promise<SiteContent> {
  const schema = parseSchema(await fetchSchema(url, token))
  return {
    schema,
    source: {
      find: async (collection, query) =>
        (await ask(url, `content/${encodeURIComponent(collection)}/query`, token, "read", withoutEmpty(query))) as EntryJson[],
      singleton: async (name, include) =>
        (await ask(url, `singletons/${encodeURIComponent(name)}?q=${encodeURIComponent(JSON.stringify({ include }))}`, token, "read")) as EntryJson | null,
    },
    async openFile(file) {
      const response = await fetch(file.url, { redirect: "follow", signal: AbortSignal.timeout(5 * 60_000) })
      if (response.status === 404) return null
      if (!response.ok || !response.body) throw new CliError(`Can't read ${file.url}: ${response.status} ${response.statusText}`)
      return response.body
    },
    close: async () => {},
  }
}

/** Only reachable on this computer, so no visitor could load it. A path without a host is one too. */
export function isLocalFile(url: string): boolean {
  if (!URL.canParse(url)) return true
  const host = new URL(url).hostname.toLowerCase()
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127\./.test(host) || host === "0.0.0.0"
}
