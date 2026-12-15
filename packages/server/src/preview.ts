import { fillPreviewUrl, type ParsedEntity, type ParsedSchema } from "@powcket/schema/validate"
import type { Store } from "./content/store.ts"
import type { Db } from "./db/open.ts"
import { ApiError } from "./errors.ts"
import { readSetting, saveSetting } from "./settings.ts"

const WEBSITE_URL = "websiteUrl"
/** Where a website finds the key in the address of a preview. The SDK reads the same name. */
const PARAMETER = "powcket-preview"

/** Where the website runs that entries are previewed on, or null if nobody has said. */
export const readWebsiteUrl = (db: Db): Promise<string | null> => readSetting(db.kysely, WEBSITE_URL)

export const saveWebsiteUrl = (db: Db, url: string | null): Promise<void> => saveSetting(db.kysely, WEBSITE_URL, url)

/** An entry's page on the website, or what is needed before there is one. */
export type Preview = { url: string } | { needs: "page" | "website" } | { needs: "values"; fields: string[] }

/** Puts together the address where the website shows the draft of an entry. */
export async function previewOf(
  { db, store }: { db: Db; store: Store },
  entity: ParsedEntity,
  id: string | undefined,
  makeKey: () => Promise<string>,
  /** The website to use when Settings has none, as `powcket dev` gives it. */
  fallback?: string,
): Promise<Preview> {
  const entry =
    entity.kind === "singleton"
      ? ((await store.getSingleton(entity.name, { stage: "draft" })) ?? {})
      : id === undefined ? undefined : (await store.find(entity.name, { stage: "draft", where: { id }, limit: 1 }))[0]
  if (!entry) throw new ApiError("not_found", "There is no entry with this id")

  if (entity.previewUrl === undefined) return { needs: "page" }
  const website = entity.previewUrl.startsWith("/") ? ((await readWebsiteUrl(db)) ?? fallback ?? null) : undefined
  if (website === null) return { needs: "website" }
  const filled = fillPreviewUrl(entity.previewUrl, entry)
  if ("missing" in filled) return { needs: "values", fields: filled.missing }
  const url = new URL(filled.address, website)
  // Not with searchParams, which would also write the rest of the query in another way.
  url.search += `${url.search === "" ? "?" : "&"}${PARAMETER}=${await makeKey()}`
  return { url: url.href }
}

/** The websites that the admin may show in a frame. */
export async function frameOrigins(db: Db, schema: ParsedSchema, extra: string[] = []): Promise<string[]> {
  const website = await readWebsiteUrl(db)
  const complete = [...schema.entities.values()].flatMap(({ previewUrl }) =>
    previewUrl === undefined || previewUrl.startsWith("/") ? [] : [new URL(previewUrl).origin],
  )
  return [...new Set([...(website === null ? [] : [website]), ...complete, ...extra])]
}
