import type { ParsedSchema } from "@powcket/schema/validate"
import { sql, type Kysely } from "kysely"
import type { Db } from "../db/open.ts"
import { tableExists, textType } from "../db/tables.ts"

/**
 * Columns every content table has that older versions of powcket didn't create. Add new ones here, and
 * they are added to existing tables on the next start as well as to new tables.
 */
export const SYSTEM_UPGRADES: { column: string; type: "text" }[] = [{ column: "updatedBy", type: "text" }]

/**
 * Adds the system columns that are missing from the tables powcket created, which are the ones in the schema it
 * last applied. Returns the names of the tables it changed. Run it in the transaction that holds the schema lock.
 */
export async function upgradeTables(trx: Kysely<any>, kind: Db["kind"], schema: ParsedSchema | null): Promise<string[]> {
  const changed: string[] = []
  for (const { name } of schema?.entities.values() ?? []) {
    if (!(await tableExists(trx, kind, name))) continue
    const have = new Set(await columnsOf(trx, kind, name))
    const missing = SYSTEM_UPGRADES.filter(({ column }) => !have.has(column))
    for (const { column } of missing) await trx.schema.alterTable(name).addColumn(column, textType(kind)).execute()
    if (missing.length > 0) changed.push(name)
  }
  return changed
}

async function columnsOf(trx: Kysely<any>, kind: Db["kind"], table: string): Promise<string[]> {
  const query =
    kind === "postgres"
      ? sql<{ name: string }>`select column_name as name from information_schema.columns where table_schema = current_schema() and table_name = ${table}`
      : sql<{ name: string }>`select name from pragma_table_info(${table})`
  return (await query.execute(trx)).rows.map((row) => row.name)
}
