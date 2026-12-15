// Adds example content to powcket and publishes it: three news entries, an About page made of blocks, and the home
// page. Run it with `pnpm seed`, with POWCKET_URL and POWCKET_TOKEN (a token with the write scope) set.
// It is safe to run twice: it skips what is already there.
import { createClient } from "@powcket/sdk"
import type { Schema } from "./powcket.schema.ts"

const url = process.env.POWCKET_URL
const token = process.env.POWCKET_TOKEN
if (!url || !token) {
  console.error("Set POWCKET_URL to the address of powcket and POWCKET_TOKEN to a token with the write scope.")
  process.exit(1)
}
const cms = createClient<Schema>({ url, token })

const text = (...paragraphs: string[]) => ({
  type: "doc" as const,
  content: paragraphs.map((paragraph) => ({ type: "paragraph", content: [{ type: "text", text: paragraph }] })),
})

const news = [
  {
    slug: "the-workshop-opens",
    title: "The workshop opens",
    date: "2026-03-02",
    summary: "Lantern & Co now has a workshop of its own, with room for six makers.",
    body: text("After two years in a shared space, we have a workshop of our own.", "Come and see it on any Saturday morning."),
    // The address this article had on the old website, which now sends people here.
    oldAddress: "/2026/03/workshop",
  },
  {
    slug: "lamps-for-the-library",
    title: "Lamps for the library",
    date: "2026-06-18",
    summary: "Forty reading lamps, made by hand for the town library.",
    body: text("The town library asked us for reading lamps that are quiet to look at and easy to repair."),
  },
  {
    slug: "repair-days",
    title: "Repair days",
    date: "2026-11-05",
    summary: "Bring a lamp that no longer works, and we will fix it with you.",
    body: text("On the first Saturday of each month, we repair lamps of any make, for free."),
  },
]

const ids: string[] = []
for (const data of news) ids.push(await ensure(cms.news, data.slug, data))
await ensure(cms.pages, "about", {
  slug: "about",
  title: "About",
  summary: "Who makes the lamps at Lantern & Co, and how.",
  body: [
    { type: "hero", heading: "About Lantern & Co", text: "Lamps made by hand, to last and to be repaired." },
    { type: "richText", body: text("We are a small workshop of six makers. Every lamp is made to order, from parts you can replace.") },
    { type: "latestNews", heading: "Latest news" },
    { type: "callToAction", label: "Read all the news", href: "/news" },
  ],
})

const home = await cms.home.get({ stage: "draft" })
if (home?.heading) console.log("Skipped the home page, it exists")
else {
  await cms.home.update({
    heading: "Lamps made by hand",
    intro: "Lantern & Co makes lamps that last, and repairs the ones that don't.",
    featured: ids.slice(0, 2),
  })
  await cms.home.publish()
  console.log("Published the home page")
}

/**
 * Creates the entry and publishes it, and returns its id. If an earlier run made it but stopped before publishing,
 * it only publishes it. Drafts are looked for too, so an entry that was never published is not made twice.
 */
async function ensure<D extends object>(collection: Collection<D>, slug: string, data: D): Promise<string> {
  const draft = await collection.findOne({ where: { slug }, stage: "draft" })
  if (draft && (await collection.findOne({ where: { slug } }))) {
    console.log(`Skipped ${slug}, it exists`)
    return draft.id
  }
  const entry = draft ?? (await collection.create(data))
  await collection.publish(entry.id)
  console.log(`Published ${slug}`)
  return entry.id
}

// What the two collections have in common, so one function can seed them.
type Collection<D> = {
  findOne(query: { where: { slug: string }; stage?: "draft" }): Promise<{ id: string } | null>
  create(data: D): Promise<{ id: string }>
  publish(id: string): Promise<unknown>
}
