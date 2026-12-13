import type { Stage } from "@powcket/schema"
import { sql, type RawBuilder } from "kysely"
import type { Db } from "../db/open.ts"
import { isManyRelation, joinTable } from "../db/tables.ts"
import type { ParsedEntity } from "@powcket/schema/validate"
import type { Comparison, Condition } from "./query.ts"

type Sql = RawBuilder<boolean>

const SYMBOLS = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" } as const

/** The version of an entry's published row, or null if it has none. `alias` names the draft row's table in the query. */
export const publishedVersionSql = (entity: ParsedEntity, alias: string) =>
  sql<number | null>`(select p.${sql.ref("version")} from ${sql.table(entity.name)} as p where p.${sql.ref("id")} = ${sql.ref(`${alias}.id`)} and p.${sql.ref("stage")} = 'published')`

/** Turns a checked filter into SQL. `alias` is the name of the table being filtered. */
export function whereSql(kind: Db["kind"], stage: Stage, condition: Condition, alias: string): Sql {
  let aliases = 0

  const build = (item: Condition, table: string): Sql => {
    switch (item.kind) {
      case "and":
        return join(item.items, table, sql` and `, sql`1 = 1`)
      case "or":
        return join(item.items, table, sql` or `, sql`1 = 0`)
      case "not":
        return not(build(item.item, table))
      case "isNull": {
        const column = sql.ref(`${table}.${item.column}`)
        return item.emptyList ? sql`(${column} is null or ${column} = '[]')` : sql`${column} is null`
      }
      case "compare":
        return compare(sql.ref(`${table}.${item.column}`), item.op, item.value)
      case "related": {
        const target = `r${++aliases}`
        const where = build(item.where, target)
        const isTarget = sql`${sql.ref(`${target}.stage`)} = ${stage} and ${where}`
        const from = sql`${sql.table(item.target.name)} as ${sql.id(target)}`
        if (!isManyRelation(item.field))
          return sql`exists (select 1 from ${from}
            where ${sql.ref(`${target}.id`)} = ${sql.ref(`${table}.${item.field.name}`)} and ${isTarget})`
        const link = `${target}_link`
        return sql`exists (select 1 from ${sql.table(joinTable(item.entity, item.field))} as ${sql.id(link)}
          inner join ${from} on ${sql.ref(`${target}.id`)} = ${sql.ref(`${link}.target_id`)}
          where ${sql.ref(`${link}.source_id`)} = ${sql.ref(`${table}.id`)}
            and ${sql.ref(`${link}.stage`)} = ${stage} and ${isTarget})`
      }
    }
  }

  const join = (items: Condition[], table: string, separator: RawBuilder<unknown>, whenEmpty: Sql): Sql =>
    items.length === 0 ? whenEmpty : sql`(${sql.join(items.map((item) => build(item, table)), separator)})`

  const compare = (column: RawBuilder<unknown>, op: Comparison, value: unknown): Sql => {
    switch (op) {
      case "ne":
        return not(compare(column, "eq", value))
      case "notIn":
        return not(compare(column, "in", value))
      case "in": {
        const list = value as unknown[]
        return list.length === 0 ? sql`1 = 0` : sql`${column} in (${sql.join(list)})`
      }
      case "contains":
      case "startsWith": {
        const pattern = `${op === "contains" ? "%" : ""}${escapeLike(value as string)}%`
        return sql`lower(${column}) like ${pattern} escape '\\'`
      }
      default: {
        const operand = typeof value === "boolean" && kind === "sqlite" ? Number(value) : value
        return sql`${column} ${sql.raw(SYMBOLS[op])} ${operand}`
      }
    }
  }

  return build(condition, alias)
}

/** Comparing with an empty value gives null in SQL, so count that as "no match" before reversing. */
function not(expression: Sql): Sql {
  return sql`not coalesce((${expression}), false)`
}

/** Only A-Z is lowercased, because that is all `lower` does in SQLite and in Postgres's "C" collation. */
export function escapeLike(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase()).replace(/[\\%_]/g, "\\$&")
}
