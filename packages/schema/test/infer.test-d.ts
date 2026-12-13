import { expectTypeOf } from "vitest"
import { defineSchema, type Entry, type EntryInput, type JsonValue, type RichText, type UpdatedBy } from "../src/index.ts"

const schema = defineSchema({
  collections: {
    authors: {
      fields: { name: { type: "text", required: true }, posts: { type: "relation", to: "posts", many: true } },
    },
    posts: {
      fields: {
        title: { type: "text", required: true },
        kind: { type: "select", options: ["a", "b"] },
        price: { type: "number", required: true },
        live: { type: "boolean" },
        day: { type: "date" },
        text: { type: "richtext" },
        extra: { type: "json" },
        cover: { type: "media" },
        author: { type: "relation", to: "authors" },
        body: { type: "blocks", allow: ["hero", "quote"] },
      },
    },
  },
  blocks: {
    hero: { fields: { heading: { type: "text", required: true } } },
    quote: { fields: { by: { type: "relation", to: "authors" } } },
    unused: { fields: { x: { type: "text" } } },
  },
})
type S = typeof schema
type Posts = S["collections"]["posts"]
type Post = Entry<S, Posts>
type Draft = Entry<S, Posts, "draft">
type WithAuthor = Entry<S, Posts, "published", { author: true }>
type Nested = Entry<S, Posts, "published", { author: { include: { posts: true } } }>
type WithBody = Entry<S, Posts, "published", { body: true }>
type PostInput = EntryInput<S, Posts>

expectTypeOf<Post["id"]>().toEqualTypeOf<string>()
expectTypeOf<Post["publishedAt"]>().toEqualTypeOf<string | null>()
expectTypeOf<Post["title"]>().toEqualTypeOf<string>()
expectTypeOf<Post["kind"]>().toEqualTypeOf<"a" | "b" | null>()
expectTypeOf<Post["price"]>().toEqualTypeOf<number>()
expectTypeOf<Post["live"]>().toEqualTypeOf<boolean | null>()
expectTypeOf<Post["day"]>().toEqualTypeOf<string | null>()
expectTypeOf<Post["text"]>().toEqualTypeOf<RichText | null>()
expectTypeOf<Post["extra"]>().toEqualTypeOf<JsonValue>()
expectTypeOf<Post["cover"]>().toEqualTypeOf<{ id: string } | null>()
expectTypeOf<Post["author"]>().toEqualTypeOf<{ id: string } | null>()
expectTypeOf<Post["version"]>().toEqualTypeOf<number>()
expectTypeOf<Draft["title"]>().toEqualTypeOf<string | null>()
expectTypeOf<Draft["version"]>().toEqualTypeOf<number>()
expectTypeOf<Draft["updatedBy"]>().toEqualTypeOf<UpdatedBy | null>()
expectTypeOf<Draft["publishedVersion"]>().toEqualTypeOf<number | null>()
// @ts-expect-error published entries don't say who saved
type _NoUpdatedBy = Post["updatedBy"]
// @ts-expect-error published entries don't carry the published version
type _NoPublishedVersion = Post["publishedVersion"]

expectTypeOf<Extract<Post["body"][number], { type: "hero" }>["heading"]>().toEqualTypeOf<string>()
expectTypeOf<Extract<Draft["body"][number], { type: "hero" }>["heading"]>().toEqualTypeOf<string | null>()
expectTypeOf<Extract<Post["body"][number], { type: "quote" }>["by"]>().toEqualTypeOf<{ id: string } | null>()
expectTypeOf<Post["body"][number]["type"]>().toEqualTypeOf<"hero" | "quote">()

expectTypeOf<NonNullable<WithAuthor["author"]>["name"]>().toEqualTypeOf<string>()
expectTypeOf<NonNullable<WithAuthor["author"]>["posts"]>().toEqualTypeOf<{ id: string }[]>()
expectTypeOf<NonNullable<Nested["author"]>["posts"][number]["title"]>().toEqualTypeOf<string>()
type QuoteBy = Extract<WithBody["body"][number], { type: "quote" }>["by"]
expectTypeOf<NonNullable<QuoteBy>["name"]>().toEqualTypeOf<string>()
expectTypeOf<null>().toExtend<QuoteBy>()

export const ok: PostInput = {
  title: "x",
  kind: null,
  day: new Date(),
  text: { type: "doc", content: [] },
  extra: { a: [1, null] },
  cover: { id: "m" },
  author: "id",
  body: [{ type: "hero", heading: "x" }, { type: "quote", id: "q", by: { id: "a" } }],
}
export const okAuthor: EntryInput<S, S["collections"]["authors"]> = { posts: ["a", { id: "b" }] }
// @ts-expect-error not an option
export const bad1: PostInput = { kind: "c" }
// @ts-expect-error field belongs to another block
export const bad2: PostInput = { body: [{ type: "hero", by: "id" }] }
// @ts-expect-error unknown field
export const bad3: PostInput = { titel: "x" }
// @ts-expect-error block not allowed here
export const bad4: PostInput = { body: [{ type: "unused" }] }

const labelled = defineSchema({
  collections: {
    authors: {
      label: "People",
      fields: {
        name: { type: "text", required: true, label: "Full name" },
        posts: { type: "relation", to: "posts", many: true, label: "Their posts" },
      },
    },
    posts: {
      label: "Blog posts",
      fields: {
        title: { type: "text", required: true, label: "Headline" },
        kind: { type: "select", options: ["a", "b"], label: "Kind" },
        price: { type: "number", required: true },
        live: { type: "boolean" },
        day: { type: "date" },
        text: { type: "richtext" },
        extra: { type: "json" },
        cover: { type: "media" },
        author: { type: "relation", to: "authors" },
        body: { type: "blocks", allow: ["hero", "quote"], label: "Content" },
      },
    },
  },
  blocks: {
    hero: { label: "Hero banner", fields: { heading: { type: "text", required: true } } },
    quote: { fields: { by: { type: "relation", to: "authors" } } },
    unused: { fields: { x: { type: "text" } } },
  },
})
type Labelled = typeof labelled
expectTypeOf<Entry<Labelled, Labelled["collections"]["posts"]>>().toEqualTypeOf<Post>()
expectTypeOf<EntryInput<Labelled, Labelled["collections"]["posts"]>>().toEqualTypeOf<PostInput>()
