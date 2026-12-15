# Webhooks

powcket can call an address when something changes on the live site, such as to rebuild a static website or refresh a
cached page. Drafts don't count. An owner adds webhooks under Settings, then Webhooks.

**To rebuild a static website,** make a build hook (also called deploy hook) at your host, and add its address as the
webhook. That is all: your host starts a build on any request, and needs nothing of what powcket sends with it.
[The website builder](website.md#on-cloudflare-pages) shows this for Cloudflare Pages.

**To refresh pages yourself,** receive the events in your website. The secret was shown when you added the webhook:

```ts
import { readWebhook } from "@powcket/sdk/webhooks"

export async function POST(request: Request): Promise<Response> {
  try {
    for (const event of await readWebhook(request, process.env.POWCKET_WEBHOOK_SECRET)) {
      if ("entry" in event) refresh(event.type, event.entry.slug, event.entry.previousSlug)
    }
  } catch {
    return new Response(null, { status: 401 }) // powcket tries again later
  }
  return new Response(null, { status: 204 })
}
```

`readWebhook` throws if the request isn't from powcket, was changed, or is more than 5 minutes old. It reads at most
1 MB of a request, far more than powcket sends, so a request from someone else can't fill the memory. Requests follow
[Standard Webhooks](https://www.standardwebhooks.com), which has libraries for other languages.

| Event | When |
|---|---|
| `entry.published` | Something goes live for the first time, or again after being unpublished |
| `entry.updated` | Changes to something that is live are published |
| `entry.unpublished`, `entry.deleted` | Something that was live is gone |
| `file.updated`, `file.deleted` | The alt text of a file in published content changes, or the file is deleted |
| `test` | An owner chooses Send test |

An entry's event says its `type`, such as `news`, its `id` and its `slug`, with the `previousSlug` if that changed. It
doesn't have the content: read that from powcket, so you always get the newest.

- **Events are collected for about 2 seconds,** so publishing 25 entries at once is one request, and one rebuild.
- **If your website doesn't answer** with a 2xx status within 10 seconds, powcket tries again, with longer and longer
  pauses. After 3 days it drops what it couldn't send, and Settings says so. Rebuild the website then to catch up.
- **An event can arrive twice,** for example if an answer got lost, also together with newer ones. Its `id` stays the
  same, so skip by that if twice is a problem.
- **`powcket dev` only calls addresses on the same computer,** so a copy of the live database can't reach the live
  website.
- **Addresses on the server's own network work,** such as `http://127.0.0.1:3000` or another container, but when one
  fails, Settings only says that it failed. Otherwise a test would show which addresses and ports there answer.
  Link-local addresses, such as `169.254.169.254`, are never called.
