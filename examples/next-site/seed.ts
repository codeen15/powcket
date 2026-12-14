// Adds example content to powcket and publishes it: three news entries, two whitepapers and the home page.
// Run it with `pnpm seed`, with POWCKET_URL and POWCKET_TOKEN (a token with the write scope) set.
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

// Oldest first: news is listed by when it was published, newest first.
const news = [
  {
    slug: "new-berth-at-the-east-quay",
    title: "A new berth at the east quay",
    summary: "The east quay now has room for two more vessels.",
    body: text(
      "The east quay reopened this week with a second berth, after eight months of work.",
      "Aisyah Rahman, who leads the project, says the extra berth cuts the waiting time for most vessels.",
    ),
  },
  {
    slug: "shorter-queues-at-the-gate",
    title: "Shorter queues at the gate",
    summary: "Booking a slot ahead has halved the wait for trucks.",
    body: text("Trucks that book a slot ahead now pass the gate in minutes. Booking is open to every carrier."),
  },
  {
    slug: "harbour-works-turns-fifty",
    title: "Harbour Works turns fifty",
    summary: "A look back at five decades on the water.",
    body: text("Harbour Works opened with two cranes and a shed. Today it moves goods for the whole region."),
  },
]

const whitepapers = [
  {
    slug: "cutting-turnaround-time",
    title: "Cutting turnaround time",
    summary: "What we measured on the east quay, and what we changed.",
    category: "Research" as const,
  },
  {
    slug: "booking-a-slot",
    title: "A guide to booking a slot",
    summary: "How carriers book, change and cancel a slot at the gate.",
    category: "Guide" as const,
  },
]

for (const { slug, ...data } of news) {
  if (await isNew(cms.news, slug)) await publish(cms.news, { slug, ...data })
}
for (const { slug, ...data } of whitepapers) {
  if (await isNew(cms.whitepapers, slug)) await publish(cms.whitepapers, { slug, ...data })
}
if (await isNew(cms.pages, "home")) {
  await publish(cms.pages, {
    slug: "home",
    title: "Home",
    body: [
      { type: "hero", heading: "Harbour Works", text: "Moving goods through the east coast since 1976." },
      { type: "richText", body: text("We run the quays, the gate and the yard, so that your goods leave when you planned.") },
      { type: "latestNews", heading: "Latest news", limit: 3 },
      { type: "callToAction", label: "Read our whitepapers", href: "/whitepapers" },
    ],
  })
}

/** Whether there is no entry with this slug yet. Drafts count, so an entry that wasn't published is not made twice. */
async function isNew(collection: Collection, slug: string): Promise<boolean> {
  const found = await collection.findOne({ where: { slug }, stage: "draft" })
  if (found) console.log(`Skipped ${slug}, it exists`)
  return !found
}

async function publish(collection: Collection, data: Record<string, unknown>): Promise<void> {
  const entry = await collection.create(data)
  await collection.publish(entry.id)
  console.log(`Published ${data.slug}`)
}

// The collections share the methods this script uses, but their types differ, so they are loose here.
type Collection = {
  findOne(query: { where: { slug: string }; stage: "draft" }): Promise<unknown>
  create(data: any): Promise<{ id: string }>
  publish(id: string): Promise<unknown>
}
