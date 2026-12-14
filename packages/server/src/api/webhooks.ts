import type { Webhooks } from "../webhooks/webhooks.ts"
import { bodyOf, idOf, type AddRoute } from "./access.ts"

/** Owners say here who hears about changes on the live site. */
export function addWebhookRoutes(route: AddRoute, webhooks: Webhooks): void {
  route("GET", "/api/webhooks", "manage", async (c) => c.json({ data: await webhooks.list() }))
  route("POST", "/api/webhooks", "manage", async (c) => c.json({ data: await webhooks.create(await bodyOf(c)) }, 201))
  route("PATCH", "/api/webhooks/:id", "manage", async (c) => c.json({ data: await webhooks.change(idOf(c, "webhook"), await bodyOf(c)) }))
  route("DELETE", "/api/webhooks/:id", "manage", async (c) => {
    await webhooks.remove(idOf(c, "webhook"))
    return c.json({ data: null })
  })
  route("POST", "/api/webhooks/:id/secret", "manage", async (c) => c.json({ data: await webhooks.renewSecret(idOf(c, "webhook")) }))
  route("POST", "/api/webhooks/:id/test", "manage", async (c) => c.json({ data: { problem: await webhooks.test(idOf(c, "webhook")) } }))
  route("POST", "/api/webhooks/:id/retry", "manage", async (c) => c.json({ data: await webhooks.retry(idOf(c, "webhook")) }))
}
