import type { UpdatedBy } from "@powcket/schema"
import type { Kysely } from "kysely"
import { TOKENS, USERS } from "../auth/tables.ts"
import { inBatches } from "./links.ts"

/** Who made a change. */
export type Actor = { kind: "user" | "token"; id: string }

const TABLES = { user: USERS, token: TOKENS } as const

/** How an actor is kept in the `updatedBy` column. */
export const actorValue = (actor: Actor | null | undefined): string | null =>
  actor ? `${actor.kind}:${actor.id}` : null

/**
 * Turns stored `updatedBy` values into the names to show. A user or token that has been removed is missing
 * from the answer.
 */
export async function namesOf(trx: Kysely<any>, values: (string | null)[]): Promise<Map<string, UpdatedBy>> {
  const ids: Record<Actor["kind"], string[]> = { user: [], token: [] }
  for (const value of new Set(values)) {
    const split = value?.indexOf(":") ?? -1
    const kind = value?.slice(0, split)
    if (value && (kind === "user" || kind === "token")) ids[kind].push(value.slice(split + 1))
  }
  const names = new Map<string, UpdatedBy>()
  for (const kind of ["user", "token"] as const)
    for (const batch of inBatches(ids[kind])) {
      const rows = await trx.selectFrom(TABLES[kind]).select(["id", "name"]).where("id", "in", batch).execute()
      for (const row of rows) names.set(`${kind}:${row.id}`, { kind, name: row.name })
    }
  return names
}
