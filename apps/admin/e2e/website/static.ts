import { createClient } from "../../../../packages/sdk/src/index.ts"
import { onPreviewChange, previewKey } from "../../../../packages/sdk/src/preview.ts"
import type { Schema } from "../powcket.schema.ts"

// A page of a static website: the browser gets the content, and draws it again after each save.
const { cms, token } = document.body.dataset as { cms: string; token: string }

async function draw(preview: string | undefined) {
  const client = createClient<Schema>({ url: cms, token, preview })
  const slug = new URLSearchParams(location.search).get("slug")
  const entry = await client.news.findOne({ where: { slug } })
  document.querySelector("h1")!.textContent = entry ? entry.title : "Not found"
}
void draw(previewKey(location.href))
onPreviewChange(cms, (key) => void draw(key))
