import { expectTypeOf } from "vitest"
import { readWebhook } from "../src/webhooks.ts"

export async function handle(request: Request) {
  for (const event of await readWebhook(request, process.env.SECRET)) {
    if (event.event === "file.deleted") {
      expectTypeOf(event.file.id).toEqualTypeOf<string>()
      // @ts-expect-error a file event has no entry
      event.entry
    }
    if (event.event === "entry.updated") expectTypeOf(event.entry.previousSlug).toEqualTypeOf<string | undefined>()
    // @ts-expect-error not every event has an entry
    event.entry
  }
}
