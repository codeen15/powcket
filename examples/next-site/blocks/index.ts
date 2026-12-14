import type { BlockComponents } from "@powcket/sdk/react"
import type { Page } from "../lib/cms.ts"
import { CallToAction } from "./CallToAction.tsx"
import { Hero } from "./Hero.tsx"
import { LatestNews } from "./LatestNews.tsx"
import { RichTextBlock } from "./RichText.tsx"

/** One component per block a page allows. A block added to the schema without one here fails `pnpm typecheck`. */
export const blocks: BlockComponents<Page["body"]> = {
  hero: Hero,
  richText: RichTextBlock,
  latestNews: LatestNews,
  callToAction: CallToAction,
}
