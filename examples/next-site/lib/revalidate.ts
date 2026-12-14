import type { WebhookEvent } from "@powcket/sdk/webhooks"

/** What the website refreshes: one path, or the whole website. */
export type Refresh = { path: string; type?: "layout" }

/**
 * The pages that show what an event changed. The home page lists the latest news, so news refreshes it too. A file
 * can be on any page, so a file event refreshes them all.
 */
export function pathsFor(events: WebhookEvent[]): Refresh[] {
  const paths = new Map<string, Refresh>()
  const add = (path: string, type?: "layout") => paths.set(path, type ? { path, type } : { path })

  for (const event of events) {
    if (event.event === "file.updated" || event.event === "file.deleted") return [{ path: "/", type: "layout" }]
    if (!("entry" in event)) continue
    const { slug, previousSlug } = event.entry
    switch (event.type) {
      case "news":
        add("/")
        add("/news")
        // The old address of an article that has moved is gone now.
        for (const name of [slug, previousSlug]) if (name) add(`/news/${encodeURIComponent(name)}`)
        break
      case "whitepapers":
        // The list and the page of each category.
        add("/whitepapers", "layout")
        break
      case "pages":
        if (slug === "home" || previousSlug === "home") add("/")
        break
    }
  }
  return [...paths.values()]
}
