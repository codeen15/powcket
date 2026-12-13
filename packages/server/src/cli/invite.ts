import type { Io, Settings } from "../cli.ts"
import { withAuth } from "./database.ts"
import { joinLink } from "./output.ts"

export async function invite({ databaseUrl, role = "editor", url, publicUrl }: Settings, io: Io): Promise<number> {
  return withAuth(databaseUrl, async (auth) => {
    const { code } = await auth.createInvite(role)
    io.error(`This code creates one account with the role "${role}". It works for 7 days, and isn't shown again:`)
    // Without an address there is no link to make, and the code stays alone for scripts.
    const base = url ?? publicUrl
    io.out(base === undefined ? code : `${joinLink(base, code)}\nOr enter this code: ${code}`)
    return 0
  })
}
