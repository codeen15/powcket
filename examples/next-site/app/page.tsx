import { Blocks } from "@powcket/sdk/react"
import { blocks } from "../blocks/index.ts"
import { read } from "../lib/content.ts"

// Built once and refreshed by powcket's webhooks. With a preview key, /preview/[key] shows this page with drafts.
export default async function Home({ params }: { params?: Promise<{ key?: string }> }) {
  const key = (await params)?.key
  const page = await read(key, (cms) => cms.pages.findOne({ where: { slug: "home" }, include: { body: true } }))
  if (!page) return <p className="empty">Publish a page with the slug "home" in powcket to see it here.</p>
  return <Blocks value={page.body} components={blocks} />
}
