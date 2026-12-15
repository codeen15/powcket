import { isStorableText, type ParsedSchema } from "@powcket/schema/validate"
import type { Context } from "hono"
import type { Auth } from "../auth/auth.ts"
import type { Store } from "../content/store.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import { hostOf, parseOrigin, wrongUrl } from "../files/domain.ts"
import { previewOf, readWebsiteUrl, saveWebsiteUrl } from "../preview.ts"
import { bodyOf, type AddRoute, type Env } from "./access.ts"

export type PreviewRouteOptions = {
  db: Db
  store: Store
  schema: ParsedSchema
  auth: Auth
  publicUrl: string | undefined
  websiteFor?: ((adminHost: string) => string | undefined) | undefined
}

/** Where entries can be previewed, and the address of one. */
export function addPreviewRoutes(route: AddRoute, { db, store, schema, auth, publicUrl, websiteFor }: PreviewRouteOptions): void {
  const answer = async (c: Context<Env>) => c.json({ data: { url: await readWebsiteUrl(db) } })
  route("GET", "/api/settings/preview", "manage", answer)
  route("PUT", "/api/settings/preview", "manage", async (c) => {
    const body = await bodyOf(c)
    if (typeof body !== "object" || body === null || Object.keys(body).some((key) => key !== "url"))
      throw new ApiError("invalid", 'Send an object with only "url"')
    const input = (body as { url?: unknown }).url
    const url = input === null ? null : parseOrigin(input, "https://www.example.com")
    // The admin refuses to be shown in a frame.
    if (url !== null && [c.req.url, ...(publicUrl === undefined ? [] : [publicUrl])].some((own) => hostOf(own) === hostOf(url)))
      throw wrongUrl("is the address of the admin. Fill in the address of your website")
    await saveWebsiteUrl(db, url)
    return answer(c)
  })

  // Only for people: the key it gives is for whoever is logged in.
  route("POST", "/api/preview", "account", async (c) => {
    const { type, id } = ((await bodyOf(c)) ?? {}) as Record<string, unknown>
    const entity = typeof type === "string" ? schema.entities.get(type) : undefined
    if (!entity) throw new ApiError("not_found", "There is no collection or singleton with this name")
    const { id: userId } = c.get("access")
    const fallback = websiteFor?.(new URL(c.req.url).host)
    return c.json({ data: await previewOf({ db, store }, entity, isStorableText(id) ? id : undefined, () => auth.createPreviewKey(userId), fallback) })
  })
}
