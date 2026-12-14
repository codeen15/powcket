import { defineSchema } from "@powcket/schema"
import { expectTypeOf } from "vitest"
import { createClient, type FindQuery, type MediaFile } from "../src/index.ts"

const schema = defineSchema({
  collections: {
    authors: {
      fields: { name: { type: "text", required: true }, posts: { type: "relation", to: "posts", many: true } },
    },
    posts: {
      fields: {
        title: { type: "text", required: true },
        kind: { type: "select", options: ["a", "b"] },
        price: { type: "number" },
        day: { type: "date" },
        author: { type: "relation", to: "authors" },
        editor: { type: "relation", to: "authors", required: true },
        body: { type: "blocks", allow: ["hero", "quote"] },
        cover: { type: "media", required: true },
      },
    },
  },
  singletons: { siteSettings: { fields: { name: { type: "text", required: true } } } },
  blocks: {
    hero: { fields: { heading: { type: "text", required: true }, image: { type: "media" } } },
    quote: { fields: { by: { type: "relation", to: "authors" } } },
    unused: { fields: { x: { type: "text" } } },
  },
})
const cms = createClient<typeof schema>({ url: "http://localhost:4400" })

export async function types() {
  const [plain] = await cms.posts.find()
  expectTypeOf(plain!.title).toEqualTypeOf<string>()
  expectTypeOf(plain!.author).toEqualTypeOf<{ id: string } | null>()

  const found = await cms.posts.findOne({
    where: {
      author: { name: "Ann", posts: { title: { contains: "x" } } },
      kind: { in: ["a"] },
      price: { gte: 1, lt: 5 },
      day: { gt: new Date() },
      createdAt: { lt: "2026-01-01" },
      body: { isNull: false },
      OR: [{ title: "x" }, { NOT: { price: null } }],
    },
    include: { author: { include: { posts: true } }, body: true },
    orderBy: [{ publishedAt: "desc" }, { title: "asc" }],
  })
  expectTypeOf(found?.author?.name).toEqualTypeOf<string | undefined>()
  expectTypeOf(found?.author?.posts[0]?.title).toEqualTypeOf<string | undefined>()
  for (const block of found?.body ?? []) {
    if (block.type === "hero") expectTypeOf(block.heading).toEqualTypeOf<string>()
    else expectTypeOf(block.by?.name).toEqualTypeOf<string | undefined>()
    // @ts-expect-error this block isn't allowed in the field
    if (block.type === "unused") return
  }

  const [draft] = await cms.posts.find({ stage: "draft" })
  expectTypeOf(draft!.title).toEqualTypeOf<string | null>()
  expectTypeOf((await cms.posts.create({})).title).toEqualTypeOf<string | null>()
  expectTypeOf((await cms.posts.publish("id")).title).toEqualTypeOf<string>()
  expectTypeOf((await cms.siteSettings.get())?.name).toEqualTypeOf<string | undefined>()

  // Files
  expectTypeOf(plain!.cover).toEqualTypeOf<{ id: string }>()
  // @ts-expect-error only included files have an address
  void plain!.cover.url
  const [withFiles] = await cms.posts.find({ include: { cover: true, body: true } })
  expectTypeOf(withFiles!.cover).toEqualTypeOf<MediaFile | null>() // it may be deleted, even when required
  expectTypeOf(withFiles!.cover!.url).toEqualTypeOf<string>()
  for (const block of withFiles!.body) if (block.type === "hero") expectTypeOf(block.image).toEqualTypeOf<MediaFile | null>()
  for (const block of plain!.body) if (block.type === "hero") expectTypeOf(block.image).toEqualTypeOf<{ id: string } | null>()
  const [author] = await cms.authors.find({ include: { posts: { include: { cover: true } } } })
  expectTypeOf(author!.posts[0]!.cover).toEqualTypeOf<MediaFile | null>()
  const [maybe] = await cms.posts.find({ include: { cover: Math.random() > 0.5 ? true : undefined } })
  expectTypeOf(maybe!.cover).toEqualTypeOf<MediaFile | { id: string } | null>()
  // @ts-expect-error a file has nothing to include
  await cms.posts.find({ include: { cover: { include: {} } } })

  // A stage or include that is only sometimes given has to allow for both answers.
  const preview = Math.random() > 0.5
  const options: { stage?: "draft" | "published" } = {}
  const query: FindQuery<typeof schema, (typeof schema)["collections"]["posts"]> = {}
  const [a] = await cms.posts.find({ stage: preview ? "draft" : undefined })
  const [b] = await cms.posts.find({ stage: options.stage })
  const [c] = await cms.posts.find({ ...(preview && { stage: "draft" as const }) })
  const [d] = await cms.posts.find(query)
  const e = await cms.siteSettings.get({ stage: preview ? "draft" : undefined })
  expectTypeOf(a!.title).toEqualTypeOf<string | null>()
  expectTypeOf(b!.title).toEqualTypeOf<string | null>()
  expectTypeOf(c!.title).toEqualTypeOf<string | null>()
  expectTypeOf(d!.title).toEqualTypeOf<string | null>()
  expectTypeOf(e!.name).toEqualTypeOf<string | null>()
  const [always] = await cms.posts.find({ stage: preview ? "published" : undefined })
  expectTypeOf(always!.title).toEqualTypeOf<string>()

  const [f] = await cms.posts.find({ include: preview ? { editor: true } : undefined })
  const [g] = await cms.posts.find({ include: { editor: preview ? true : undefined } })
  for (const post of [f!, g!, d!]) {
    expectTypeOf<null>().toExtend<typeof post.editor>()
    // @ts-expect-error the author may not have been included, so there may be no name
    void post.editor?.name
    if (post.editor && "name" in post.editor) expectTypeOf(post.editor.name).toExtend<string | null>()
  }

  // @ts-expect-error unknown field
  await cms.posts.find({ where: { titel: "x" } })
  // @ts-expect-error not an option
  await cms.posts.find({ where: { kind: "c" } })
  // @ts-expect-error unknown field of the related entry
  await cms.posts.find({ where: { author: { nam: "x" } } })
  // @ts-expect-error a list of entries can't be compared with an id
  await cms.authors.find({ where: { posts: "id" } })
  // @ts-expect-error numbers have no contains
  await cms.posts.find({ where: { price: { contains: "1" } } })
  // @ts-expect-error text can't be included
  await cms.posts.find({ include: { title: true } })
  // @ts-expect-error blocks can't be sorted by
  await cms.posts.find({ orderBy: { body: "asc" } })
  // @ts-expect-error unknown option
  await cms.posts.find({ wher: {} })
  // @ts-expect-error unknown collection
  await cms.nope.find()
  // @ts-expect-error singletons have no find
  await cms.siteSettings.find()
  // @ts-expect-error collections need an id
  await cms.posts.publish()

  await cms.siteSettings.publish()
  await cms.siteSettings.publish({ version: 1 })
  await cms.siteSettings.update({ name: "x" })
  await cms.siteSettings.update({ name: "x" }, { version: 1 })
  await cms.posts.publish("id", { version: 1 })
  await cms.posts.publish("id", {})
  await cms.posts.update("id", { title: "x" }, {})
  // @ts-expect-error an empty object can't be told from an id, so a singleton needs a version or nothing
  await cms.siteSettings.publish({})
  // @ts-expect-error the same goes for undefined
  await cms.siteSettings.publish(undefined)
  // @ts-expect-error the options of a singleton need a version
  await cms.siteSettings.update({ name: "x" }, {})
  // @ts-expect-error the version is a number
  await cms.siteSettings.publish({ version: "1" })
}

// A preview shows drafts, but the types stay those of published content.
const previewing = createClient<typeof schema>({ url: "http://localhost:4400", preview: undefined as string | undefined })
export async function previews() {
  expectTypeOf((await previewing.posts.find())[0]!.title).toEqualTypeOf<string>()
  expectTypeOf((await previewing.posts.find({ stage: "draft" }))[0]!.title).toEqualTypeOf<string | null>()
}
