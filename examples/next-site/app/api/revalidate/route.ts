import { revalidatePath } from "next/cache"
import { readWebhook, WebhookError } from "@powcket/sdk/webhooks"
import { pathsFor } from "../../../lib/revalidate.ts"

/**
 * powcket calls this when something changes on the live site. Add its address, such as
 * https://example.com/api/revalidate, under Settings, then Webhooks, and put the secret it shows in
 * POWCKET_WEBHOOK_SECRET.
 */
export async function POST(request: Request): Promise<Response> {
  let events
  try {
    events = await readWebhook(request, process.env.POWCKET_WEBHOOK_SECRET)
  } catch (error) {
    // Not from powcket, or the secret here isn't the one it has. Refresh nothing.
    if (error instanceof WebhookError) return new Response(null, { status: 401 })
    throw error
  }
  for (const { path, type } of pathsFor(events)) {
    if (type) revalidatePath(path, type)
    else revalidatePath(path)
  }
  return new Response(null, { status: 204 })
}
