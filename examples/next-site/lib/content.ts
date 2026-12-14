import { PowcketError } from "@powcket/sdk"
import { cms } from "./cms.ts"

/**
 * Reads content for a page. With a preview key (see `proxy.ts`) the page shows drafts. If powcket doesn't accept the
 * key, because it has expired or isn't one, the page shows what is published, so it never fails because of the key.
 *
 * `L` is the whole function, not its result: inferring the result type made TypeScript give up on these deep types.
 */
export async function read<L extends (client: ReturnType<typeof cms>) => Promise<unknown>>(
  key: string | undefined,
  load: L,
): Promise<Awaited<ReturnType<L>>> {
  if (key !== undefined) {
    try {
      return (await load(cms(key))) as Awaited<ReturnType<L>>
    } catch (error) {
      if (!(error instanceof PowcketError && error.status === 401)) throw error
    }
  }
  return (await load(cms())) as Awaited<ReturnType<L>>
}
