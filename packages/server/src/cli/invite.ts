import type { Io, Settings } from "../cli.ts"
import { withAuth } from "./database.ts"

export async function invite({ databaseUrl, role = "editor" }: Settings, io: Io): Promise<number> {
  return withAuth(databaseUrl, async (auth) => {
    const { code } = await auth.createInvite(role)
    io.error(`This code creates one account with the role "${role}". It works for 7 days, and isn't shown again:`)
    io.out(code)
    return 0
  })
}
