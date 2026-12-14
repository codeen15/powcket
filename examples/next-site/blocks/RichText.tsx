import type { Block } from "../lib/cms.ts"
import { RichText } from "../lib/RichText.tsx"

export function RichTextBlock({ body }: Block<"richText">) {
  return (
    <section className="prose">
      <RichText value={body} />
    </section>
  )
}
