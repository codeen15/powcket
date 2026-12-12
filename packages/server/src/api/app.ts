import { isStorableText, type ParsedEntity, type ParsedSchema } from "@powcket/schema/validate"
import { Hono, type Context } from "hono"
import { bodyLimit } from "hono/body-limit"
import { SINGLETON_ID, type Store } from "../content/store.ts"
import { ApiError } from "../errors.ts"

const MAX_BODY = 5 * 1024 * 1024

/** The REST API. It has no authentication yet, so it must only be reachable from this computer. */
export function createApp(store: Store, schema: ParsedSchema): Hono {
  const app = new Hono()

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      const { code, message, issues, status } = error
      return c.json({ error: { code, message, issues } }, status)
    }
    console.error(error)
    return c.json({ error: { code: "internal", message: "Something went wrong on the server", issues: [] } }, 500)
  })
  app.notFound(() => {
    throw new ApiError("not_found", "There is nothing at this address")
  })

  // Browsers let any website send plain forms and text here, but not JSON.
  app.use(async (c, next) => {
    const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase()
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && type !== "application/json")
      throw new ApiError("unsupported_media", "Send this request with Content-Type: application/json")
    await next()
  })
  app.use(
    bodyLimit({
      maxSize: MAX_BODY,
      onError: () => {
        throw new ApiError("too_large", "The request is larger than 5 MB")
      },
    }),
  )

  const named = (c: Context, kind: ParsedEntity["kind"]): string => {
    const name = c.req.param("name")!
    if (schema.entities.get(name)?.kind !== kind) throw new ApiError("not_found", `There is no ${kind} named "${name}"`)
    return name
  }
  const collection = (c: Context) => named(c, "collection")
  const singleton = (c: Context) => named(c, "singleton")
  const entryId = (c: Context): string => {
    const id = c.req.param("id")
    if (!isStorableText(id)) throw new ApiError("not_found", "There is no entry with this id")
    return id
  }
  const query = (c: Context) => parseJson(c.req.query("q") ?? "{}")
  const body = async (c: Context) => parseJson(await c.req.text())

  app.get("/api/health", (c) => c.json({ data: "ok" }))

  app.get("/api/content/:name", async (c) => c.json({ data: await store.find(collection(c), query(c)) }))
  app.get("/api/content/:name/count", async (c) => c.json({ data: await store.count(collection(c), query(c)) }))
  // The same reads for queries too long for an address.
  app.post("/api/content/:name/query", async (c) => c.json({ data: await store.find(collection(c), await body(c)) }))
  app.post("/api/content/:name/query/count", async (c) =>
    c.json({ data: await store.count(collection(c), await body(c)) }),
  )
  app.post("/api/content/:name", async (c) => c.json({ data: await store.create(collection(c), await body(c)) }, 201))
  app.patch("/api/content/:name/:id", async (c) =>
    c.json({ data: await store.update(collection(c), entryId(c), await body(c)) }),
  )
  app.delete("/api/content/:name/:id", async (c) => {
    await store.delete(collection(c), entryId(c))
    return c.json({ data: null })
  })
  app.post("/api/content/:name/:id/publish", async (c) =>
    c.json({ data: await store.publish(collection(c), entryId(c)) }),
  )
  app.post("/api/content/:name/:id/unpublish", async (c) =>
    c.json({ data: await store.unpublish(collection(c), entryId(c)) }),
  )

  app.get("/api/singletons/:name", async (c) => c.json({ data: await store.getSingleton(singleton(c), query(c)) }))
  app.patch("/api/singletons/:name", async (c) =>
    c.json({ data: await store.updateSingleton(singleton(c), await body(c)) }),
  )
  app.post("/api/singletons/:name/publish", async (c) =>
    c.json({ data: await store.publish(singleton(c), SINGLETON_ID) }),
  )
  app.post("/api/singletons/:name/unpublish", async (c) =>
    c.json({ data: await store.unpublish(singleton(c), SINGLETON_ID) }),
  )

  return app
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new ApiError("bad_query", "The request doesn't contain valid JSON")
  }
}
