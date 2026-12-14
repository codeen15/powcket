import type { Releases } from "../releases/releases.ts"
import { actorOf, bodyOf, idOf, type AddRoute } from "./access.ts"

/** Groups of entries that go live together. `onScheduleChange` tells the scheduler to look again. */
export function addReleaseRoutes(route: AddRoute, releases: Releases, onScheduleChange: () => void = () => {}): void {
  route("GET", "/api/releases", "drafts", async (c) => c.json({ data: await releases.list() }))
  route("POST", "/api/releases", "write", async (c) => c.json({ data: await releases.create(await bodyOf(c), actorOf(c)) }, 201))
  route("GET", "/api/releases/entries/:type", "drafts", async (c) => c.json({ data: await releases.entries(c.req.param("type")!) }))
  route("GET", "/api/releases/:id", "drafts", async (c) => c.json({ data: await releases.get(idOf(c, "release")) }))
  route("PATCH", "/api/releases/:id", "write", async (c) => c.json({ data: await releases.rename(idOf(c, "release"), await bodyOf(c)) }))
  route("DELETE", "/api/releases/:id", "write", async (c) => {
    await releases.remove(idOf(c, "release"))
    return c.json({ data: null })
  })
  route("PUT", "/api/releases/:id/items", "write", async (c) =>
    c.json({ data: await releases.addItem(idOf(c, "release"), await bodyOf(c), actorOf(c)) }),
  )
  route("DELETE", "/api/releases/:id/items/:type/:entryId?", "write", async (c) =>
    c.json({ data: await releases.removeItem(idOf(c, "release"), c.req.param("type")!, c.req.param("entryId")) }),
  )
  route("POST", "/api/releases/:id/publish", "write", async (c) => c.json({ data: await releases.publish(idOf(c, "release"), actorOf(c)) }))
  route("POST", "/api/releases/:id/schedule", "write", async (c) => {
    const data = await releases.schedule(idOf(c, "release"), await bodyOf(c), actorOf(c))
    onScheduleChange()
    return c.json({ data })
  })
  route("POST", "/api/releases/:id/unschedule", "write", async (c) => {
    const data = await releases.unschedule(idOf(c, "release"))
    onScheduleChange()
    return c.json({ data })
  })
}
