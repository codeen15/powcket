# Milestone 7: live preview and webhooks

This builds on the v1 design (`2026-12-12-powcket-v1-design.md`) and the designs of milestones 4 to 6, which still hold except where this one says otherwise. Today the schema accepts a `previewUrl` that nothing uses, and websites have no way to hear about changes.

**Status:** approved on 2026-12-14.

## Intent

While editing, people see their real website next to the form, including what isn't published yet. When something goes live, changes or disappears, the website hears about it, so cached and static sites can refresh themselves.

**Why:** without preview, people publish to find out what a page looks like. Without webhooks, a static site stays old until someone rebuilds it by hand.

## Decided by you

- Preview opens your page with a short-lived key in its address, and that page then reads saved drafts (option A).
- It isn't known yet what the websites are built with, so this has to work for sites with a server and for static ones.
- From milestone 6: each site can have its own addresses, changeable in Settings.

Everything else here is my call. The ones most worth checking are under "Calls to check".

## Goals

- A preview next to the editor for collections and singletons, refreshed after each save, in a desktop or a phone width.
- The website's address is a setting, so the same schema file works on a laptop and on the live site.
- Little code on the website, the same for any framework.
- Webhooks that owners manage in Settings, signed, and retried while the website is down.
- Publishing never waits for, or fails because of, a website.

## Non-goals

- Updating the preview on every keystroke. It can be added on top later.
- Clicking something in the preview to jump to its field.
- Sharing previews with people outside, with links that last longer.
- A complete log of sent webhooks, choosing which events or collections a webhook gets, and extra headers.
- The example website and framework-specific helpers. Those are milestone 8.

## Anti-goals (it has failed if)

- A preview key can change anything, or still works long after it was made.
- A website shown in the admin can act as the person who is logged in, or send the admin to another page.
- Content is published but its webhook is lost, or the other way round.
- A copy of the live database on a laptop calls the live website.
- Setup needs more than Node, or a large new dependency.

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| A. A key in the address, and the page reads drafts | Works for both kinds of site and shows real related content. Updates about a second after typing stops | **Picked by you** |
| B. Send what is typed straight to the page | Instant, but only for pages drawn in the browser. Related entries and files need extra work | Rejected for now |
| C. The website's own preview mode with a cookie | No key in the address, but needs a server, and browsers often block the cookie | Rejected |

For webhooks there was one sensible way: powcket's own database holds what still has to be sent. A queue service would be one more thing to run.

## Preview

### Where a page is

**In the schema,** `previewUrl` says where an entry's page is, usually as a path:

```ts
news: { previewUrl: "/news/{slug}", fields: { ... } }
settings: { previewUrl: "/", fields: { ... } }          // a singleton
```

- `{name}` stands for `{id}` or a text, slug, select, number or date field of that type. Any other name is an error that names the problem, like other schema mistakes. Values are encoded.
- It must start with `/`, or be a complete address for a collection that lives on another website. Complete addresses follow the rule for the website address below.
- The builder gets a "Preview page" box for collections and singletons, with the fields that can be used. It counts as a change like a label or an icon: it is in the summary, works live in production, and `powcket pull` brings it back.
- Renaming or deleting a field that is used in it is refused with the reason. The builder renames it along with the field.

**In Settings,** owners get a **Preview** screen with one box:

```
Website address
[ https://www.example.com                ]
Where your website runs. Entries open there when someone chooses Preview.
                                                   [ Save ]
```

It takes an `https://` address without a path (`http://` for localhost), and refuses the address of the admin itself. It is stored in this powcket's database, so each site has its own, and a laptop keeps `http://localhost:3000` without touching the live one.

### In the editor

```
News > Spring opening   ● Changed                    Saved   [Preview]  [Publish changes]
+--------------------------------+-------------------------------------------+
| Title                          |  [Desktop] [Phone]     Reload  Open  Close |
| [ Spring opening            ]  | +---------------------------------------+ |
| Slug                           | |                                       | |
| [ spring-opening            ]  | |     your website, with this draft     | |
| Body                           | |                                       | |
| [ ...                       ]  | |                                       | |
+--------------------------------+-------------------------------------------+
```

- **Preview** takes the place of the details panel. Whether it is open is remembered in the browser. "Open" opens the page in a new tab. In a window too narrow for both, the button does that directly.
- The button only shows where the type has a `previewUrl`. Without a website address, owners get a link to the setting, and editors read that an owner has to fill it in.
- If a value in the address is still empty, it says which: "Fill in Slug to see the preview."
- It shows the last saved draft. While there is an error or a conflict, it stays as it was.
- **It shows drafts of everything,** not only of this entry: the page looks as if every draft were published. A line at the top says so.

### The key

- The admin asks the server for the page's address (`POST /api/preview`, only for people who are logged in, not for tokens). The server fills in the draft's values and adds `powcket-preview=<key>`.
- A key works for **one hour**. It can only read content, published and drafts: not the media library, the schema's history or accounts. It stops working when the account of whoever made it is removed.
- It is signed with a secret from the database, so it works on every copy of the server and nothing has to be stored for each key. The admin gets a new one in time.

### On the website

```ts
import { createClient } from "@powcket/sdk"
import { previewKey, onPreviewChange } from "@powcket/sdk/preview"

// Where the page gets its content: on the server, or in the browser of a static site.
const cms = createClient<Schema>({ url, token, preview: previewKey(address) })

// In the browser, on pages that can be previewed.
onPreviewChange("https://cms.example.com")
```

- `previewKey(address)` returns the key in an address, or undefined. With `preview` set, the client uses that key instead of `token`, and reads drafts unless a query names its stage. Without it nothing changes.
- `onPreviewChange(powcketAddress, callback?)` listens for the admin. By default it reloads the page with the newest key and keeps the place on the page. With a callback, the site can fetch again without reloading. It only listens inside a frame, and only to messages from that address.
- **Without `onPreviewChange`,** the admin reloads the frame itself after each save. That works too, but jumps back to the top.
- **Static sites** have no page yet for an entry that was never published. They add one page that draws an entry in the browser, such as `previewUrl: "/preview?type=news&slug={slug}"`. The README shows how.
- The website has to allow being shown in the admin (`frame-ancestors`), and must not cache pages with a key. The README explains both. If the page doesn't report back, the admin shows a quiet hint about the first.

### Keeping it safe

- The admin's security policy allows frames only from the website address and from complete addresses in `previewUrl`. When that changes while someone has the admin open, the preview asks them to reload the page.
- The frame can run scripts and forms, but can't move the admin to another page.
- The key is in the address, so it can end up in the website's own logs or analytics. That is why it is short-lived and can only read.

## Webhooks

### What is sent

| Event | When |
|---|---|
| `entry.published` | Something goes live for the first time, or again after being unpublished |
| `entry.updated` | Changes to something that is live are published |
| `entry.unpublished`, `entry.deleted` | Something that was live is gone |
| `file.updated`, `file.deleted` | The alt text of a file in published content changes, or the file is deleted |
| `test` | An owner chooses Send test |

Edits to drafts send nothing, and neither does deleting something that was never live.

```json
{
  "events": [
    {
      "id": "0197…", "event": "entry.updated", "at": "2026-12-14T09:30:00.000Z",
      "kind": "collection", "type": "news",
      "entry": { "id": "6f1c…", "slug": "spring-opening", "previousSlug": "spring" }
    }
  ]
}
```

- **Several events go in one request,** after a pause of about 2 seconds. Publishing 25 entries at once starts one rebuild, not 25.
- `slug` is the value of the type's first slug field, or null. `previousSlug` is only there if the live one changed, so the old page can be refreshed too.
- There is no content in it. The website reads that from the API, and gets the newest.

### Sending

- What has to be sent is written in the same database transaction as the change itself. So it can't be lost, and publishing doesn't wait for it.
- A request has 10 seconds. Any 2xx answer counts as received, and redirects aren't followed.
- After a failure powcket tries again, first after 10 seconds, then with longer pauses up to 6 hours. Events go out in order. What couldn't be sent for **3 days** is dropped, and Settings says so.
- Several copies of the server don't send the same thing twice, except after a crash. Each event keeps its `id`, so a website can skip one it has seen.
- With `powcket dev`, only addresses on this computer are called. So a copy of the live database can't reach the live website.

### Checking who sent it

Requests are signed the way of the open Standard Webhooks convention, which has libraries for most languages. The SDK has its own:

```ts
import { readWebhook } from "@powcket/sdk/webhooks"

const events = await readWebhook(request, process.env.POWCKET_WEBHOOK_SECRET)
for (const event of events) if (event.event.startsWith("entry.")) refresh(event.type, event.entry.slug)
```

It takes a standard `Request`, throws if the signature is wrong or more than 5 minutes old, and is typed. It works in Node and at the edge.

### In Settings

Owners get a **Webhooks** screen:

```
Webhooks                                                        [ Add webhook ]
Website rebuild     https://api.example-host.com/build/…
                    Working. Last sent 2 minutes ago.        [Send test] [Edit] [Delete]
Search index        https://search.example.com/hook
                    Failing since 09:12: it answered 500.
                    4 events are waiting. Next try in 5 minutes.  [Try now] …
```

- A webhook has a name, an address and an on/off switch. While it is off, nothing is kept for it.
- The secret is shown once, when it is made. "New secret" replaces it.
- `http://` and addresses inside your own network are allowed, because a website often runs next to powcket. Only owners can add them, and powcket shows only the status of an answer, never what is in it.
- Deleting a webhook asks first, and drops what was waiting.

## Calls to check

1. **Missing values.** Drafts may lack required fields, but the SDK's types say those are always there. With `preview` the types stay as they are, because otherwise every page has to handle every empty field. So a page can fail in the preview until, say, a title is filled in.
2. **Preview shows all drafts,** also of other entries, instead of mixing this draft with published content.
3. **Links on the previewed page** lead to the normal, published pages. The key isn't carried along. Reload brings the entry's page back.
4. **`previewUrl` becomes a path** in most cases. The v1 design had a complete address there.

## Verification

- **Keys:** each route against a preview key, as with the other roles. Expired, changed and foreign keys, and a removed account.
- **Both databases:** an event is kept exactly when its change is, also when publishing fails. Two copies share the work, and a restart goes on where it stopped.
- **Sending:** a small test website that is slow, down, redirects or answers with errors. Backoff, order, dropping after 3 days, and what `dev` refuses.
- **Signing:** against the examples of Standard Webhooks, and `readWebhook` against wrong and old signatures.
- **Types:** `preview` doesn't change results, and events narrow on `event`.
- **Schema:** wrong names in `previewUrl`, renaming a field in use, and `pull` after a live edit.
- **End to end, with a small test website on another address:** edit and see the preview change, with and without `onPreviewChange`; phone width; a changed slug; a missing address; a website that tries to leave the frame; publish and see the webhook arrive. Plus accessibility checks and screenshots in light and dark.

## Documentation

README: a Preview section (schema, setting, a site with a server, a static site, allowing frames, not caching) and a Webhooks section (events, checking the signature, rebuilding a static site on a host with a build address). The v1 design gets the changes to `previewUrl`, the permission table and the list of events.

## Left to the builder

Table names and columns, the exact backoff, the format of the key, the names of the messages between admin and website, and how the copies of the server divide the sending.
