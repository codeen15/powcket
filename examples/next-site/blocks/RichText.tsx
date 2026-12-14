import type { Block } from "../lib/cms.ts"
import { RichText } from "@powcket/sdk/react"

export function RichTextBlock({ body }: Block<"richText">) {
  return (
    <section className="prose">
      <RichText value={body} />
    </section>
  )
}
