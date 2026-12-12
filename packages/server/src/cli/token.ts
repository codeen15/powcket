import type { Auth, Token } from "../auth/auth.ts"
import type { Scope } from "../auth/permissions.ts"
import type { Io, Settings } from "../cli.ts"
import { withAuth } from "./database.ts"
import { UsageError } from "./output.ts"

const MEANING: Record<Scope, string> = {
  read: "It can read published content.",
  drafts: "It can read published content and drafts.",
  write: "It can read, change and publish content.",
}

export async function token({ databaseUrl, words, scope }: Settings, io: Io): Promise<number> {
  const [action, value] = words
  const takesValue = action === "create" || action === "remove"
  if (action === undefined || !(takesValue || action === "list"))
    throw new UsageError("Use `powcket token create <name>`, `powcket token list` or `powcket token remove <id>`.")
  if (takesValue && value === undefined)
    throw new UsageError(action === "create" ? "Give the token a name, such as `powcket token create website`." : "Which token? `powcket token list` shows their ids.")
  if (!takesValue && value !== undefined) throw new UsageError("`powcket token list` doesn't take a name.")
  if (action !== "create" && scope !== undefined) throw new UsageError("--scope only works with `powcket token create`.")

  return withAuth(databaseUrl, async (auth) => {
    if (action === "create") await create(auth, value!, scope ?? "read", io)
    else if (action === "remove") {
      await auth.removeToken(value!)
      io.out("Removed the token. Anything that still uses it has lost access.")
    } else io.out(formatTokens(await auth.listTokens()))
    return 0
  })
}

async function create(auth: Auth, name: string, scope: Scope, io: Io): Promise<void> {
  const { token, secret } = await auth.createToken({ name, scope })
  io.error(`Created the token "${token.name}". ${MEANING[scope]} Save it now, because it isn't shown again:`)
  io.out(secret) // nothing else, so that a script can use the output
}

function formatTokens(tokens: Token[]): string {
  if (tokens.length === 0) return "There are no tokens yet."
  const day = (date: string | null) => date?.slice(0, 10) ?? "never"
  const rows = [
    ["Name", "Scope", "Ends in", "Created", "Last used", "Id"],
    ...tokens.map(({ id, name, scope, ending, createdAt, lastUsedAt }) => [name, scope, ending, day(createdAt), day(lastUsedAt), id]),
  ]
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)))
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column]!)).join("  ").trimEnd()).join("\n")
}
