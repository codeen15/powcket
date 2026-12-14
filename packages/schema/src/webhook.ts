// What powcket sends to webhooks. Only types, so websites don't load anything for them.

type Base = {
  /** The same when an event is sent again. Ids of later events sort after earlier ones. */
  id: string
  at: string
}

/** Something changed on the live site. Edits to drafts aren't events. */
export type EntryEvent = Base & {
  event: "entry.published" | "entry.updated" | "entry.unpublished" | "entry.deleted"
  kind: "collection" | "singleton"
  /** The name of the collection or singleton. */
  type: string
  entry: {
    id: string
    /** The value of the type's first slug field that is live, or was. */
    slug: string | null
    /** Only there when a page that was live has another slug now. */
    previousSlug?: string
  }
}

/** The alt text of a file that published content uses has changed, or the file is gone. */
export type FileEvent = Base & { event: "file.updated" | "file.deleted"; file: { id: string } }

/** An owner chose Send test. */
export type TestEvent = Base & { event: "test" }

export type WebhookEvent = EntryEvent | FileEvent | TestEvent
