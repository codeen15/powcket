import { Blocks } from "@powcket/sdk/react"
import { blocks } from "../blocks/index.ts"
import { cms } from "../lib/cms.ts"

export default async function Home() {
  const page = await cms().pages.findOne({ where: { slug: "home" }, include: { body: true } })
  if (!page) return <p className="empty">Publish a page with the slug "home" in powcket to see it here.</p>
  return <Blocks value={page.body} components={blocks} />
}
