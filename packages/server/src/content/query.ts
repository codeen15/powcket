import type { Stage } from "@powcket/schema"
import {
  isStorableText,
  normalizeDate,
  type Issue,
  type ParsedEntity,
  type ParsedField,
  type ParsedSchema,
} from "@powcket/schema/validate"
import { isManyRelation } from "../db/tables.ts"
import { ApiError } from "../errors.ts"

const MAX_LIMIT = 500
const DEFAULT_LIMIT = 50
const MAX_DEPTH = 5
const MAX_CONDITIONS = 100
const MAX_VALUES = 10_000 // SQLite allows about 32,000 in one statement
const MAX_INCLUDE_DEPTH = 3
const MAX_PATTERN = 1000

export type Comparison = "eq" | "ne" | "in" | "notIn" | "gt" | "gte" | "lt" | "lte" | "contains" | "startsWith"

/** A checked filter. Every name in it comes from the schema, so it is safe to turn into SQL. */
export type Condition =
  | { kind: "and" | "or"; items: Condition[] }
  | { kind: "not"; item: Condition }
  | { kind: "compare"; column: string; op: Comparison; value: unknown }
  | { kind: "isNull"; column: string; emptyList: boolean }
  | { kind: "related"; entity: ParsedEntity; field: ParsedField; target: ParsedEntity; where: Condition }

export type Order = { column: string; direction: "asc" | "desc" }
/** A field to replace with the content it points to. `target` is set for relations. */
export type Include = { field: ParsedField; target?: ParsedEntity; nested: Include[] }
export type Query = {
  where: Condition
  include: Include[]
  orderBy: Order[]
  limit: number
  offset: number
  stage: Stage
  /** Keeps only drafts in this state. `changed` means saved since last published. */
  status: Status | undefined
}

export type Status = "unpublished" | "published" | "changed"
const STATUSES: readonly string[] = ["unpublished", "published", "changed"]

type ValueType = "text" | "number" | "boolean" | "date" | "other"

const ORDERED = ["eq", "ne", "in", "notIn", "gt", "gte", "lt", "lte"]
const OPERATORS: Record<ValueType, ReadonlySet<string>> = {
  text: new Set([...ORDERED, "contains", "startsWith", "isNull"]),
  number: new Set([...ORDERED, "isNull"]),
  date: new Set([...ORDERED, "isNull"]),
  boolean: new Set(["eq", "ne", "isNull"]),
  other: new Set(["isNull"]),
}
const SYSTEM_COLUMNS = new Map<string, ValueType>([
  ["id", "text"],
  ["createdAt", "date"],
  ["updatedAt", "date"],
  ["publishedAt", "date"],
])
const QUERY_KEYS = new Set(["where", "include", "orderBy", "limit", "offset", "stage", "status"])

/** Checks a query from outside against the schema. Throws an ApiError listing every mistake. */
export function parseQuery(schema: ParsedSchema, entity: ParsedEntity, raw: unknown): Query {
  const input = raw ?? {}
  if (!isObject(input)) throw badQuery([{ path: "query", message: "must be an object" }])
  const issues: Issue[] = []
  const report = (path: string, message: string) => void issues.push({ path, message })

  for (const key of Object.keys(input)) if (!QUERY_KEYS.has(key)) report(key, "is not a known query option")
  const { limit = DEFAULT_LIMIT, offset = 0, stage = "published" } = input
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_LIMIT)
    report("limit", `must be a whole number from 1 to ${MAX_LIMIT}`)
  if (!Number.isSafeInteger(offset) || (offset as number) < 0) report("offset", "must be a whole number, 0 or more")
  if (stage !== "draft" && stage !== "published") report("stage", 'must be "draft" or "published"')

  const { status } = input
  if (status !== undefined) {
    if (!STATUSES.includes(status as string)) report("status", `must be one of: ${STATUSES.join(", ")}`)
    if (stage !== "draft") report("status", 'only works with stage: "draft"')
  }

  const query = {
    where: parseWhere(schema, entity, input.where ?? {}, report),
    include: parseInclude(schema, entity, input.include ?? {}, "include", 1, report),
    orderBy: parseOrder(entity, input.orderBy ?? [], report),
    limit: limit as number,
    offset: offset as number,
    stage: stage as Stage,
    status: status as Status | undefined,
  }
  if (issues.length > 0) throw badQuery(issues)
  return query
}

function badQuery(issues: Issue[]): ApiError {
  return new ApiError("bad_query", issues.map((issue) => `"${issue.path}" ${issue.message}`).join("; "), issues)
}

type Report = (path: string, message: string) => void

function parseWhere(schema: ParsedSchema, root: ParsedEntity, input: unknown, report: Report): Condition {
  let conditions = 0
  let values = 0
  const nothing: Condition = { kind: "and", items: [] } // stands in for anything that was reported

  const group = (entity: ParsedEntity, where: unknown, path: string, depth: number): Condition => {
    if (!isObject(where)) return (report(path, "must be an object"), nothing)
    if (depth > MAX_DEPTH) return (report(path, `is nested more than ${MAX_DEPTH} levels deep`), nothing)
    const items = Object.entries(where).map(([key, value]): Condition => {
      const at = `${path}.${key}`
      if (key === "AND" || key === "OR") {
        if (!Array.isArray(value)) return (report(at, "must be a list"), nothing)
        const parts = value.map((item, n) => group(entity, item, `${at}.${n}`, depth + 1))
        return { kind: key === "AND" ? "and" : "or", items: parts }
      }
      if (key === "NOT") return { kind: "not", item: group(entity, value, at, depth + 1) }
      conditions++
      const system = SYSTEM_COLUMNS.get(key)
      if (system) return compare(key, system, false, value, at)
      const field = entity.fields.get(key)
      if (!field) return (report(at, `there is no field named "${key}"`), nothing)
      if (field.type === "relation") return relation(entity, field, value, at, depth)
      return compare(key, valueType(field), field.type === "blocks", value, at)
    })
    return { kind: "and", items }
  }

  const relation = (
    entity: ParsedEntity,
    field: ParsedField & { type: "relation" },
    value: unknown,
    path: string,
    depth: number,
  ): Condition => {
    if (!field.many && (value === null || typeof value === "string")) return compare(field.name, "text", false, value, path)
    if (!isObject(value)) return (report(path, field.many ? "must be a filter" : "must be an entry id or a filter"), nothing)
    const target = schema.entities.get(field.to)!
    return { kind: "related", entity, field, target, where: group(target, value, path, depth + 1) }
  }

  const compare = (column: string, type: ValueType, isList: boolean, value: unknown, path: string): Condition => {
    if (!isObject(value)) {
      if (type === "other") return (report(path, "can only be filtered with isNull"), nothing)
      return comparison(column, type, "eq", value, path)
    }
    const entries = Object.entries(value)
    if (entries.length === 0) report(path, "needs a value or an operator")
    const items = entries.map(([op, operand]): Condition => {
      const at = `${path}.${op}`
      if (!OPERATORS[type].has(op)) return (report(at, `must be one of: ${[...OPERATORS[type]].join(", ")}`), nothing)
      if (op !== "isNull") return comparison(column, type, op as Comparison, operand, at)
      if (typeof operand !== "boolean") return (report(at, "must be true or false"), nothing)
      const isNull: Condition = { kind: "isNull", column, emptyList: isList }
      return operand ? isNull : { kind: "not", item: isNull }
    })
    return { kind: "and", items }
  }

  const comparison = (column: string, type: ValueType, op: Comparison, operand: unknown, path: string): Condition => {
    if (op === "in" || op === "notIn") {
      const list = Array.isArray(operand) ? operand.map((item) => readOperand(type, item)) : [undefined]
      values += list.length
      if (list.includes(undefined)) return (report(path, `must be a list of ${type} values`), nothing)
      return { kind: "compare", column, op, value: list }
    }
    if (operand === null && (op === "eq" || op === "ne")) {
      const isNull: Condition = { kind: "isNull", column, emptyList: false }
      return op === "eq" ? isNull : { kind: "not", item: isNull }
    }
    values++
    const value = readOperand(type, operand)
    if (value === undefined) return (report(path, `must be a ${type} value`), nothing)
    if ((op === "contains" || op === "startsWith") && (value as string).length > MAX_PATTERN)
      return (report(path, `must be at most ${MAX_PATTERN} characters`), nothing)
    return { kind: "compare", column, op, value }
  }

  const where = group(root, input, "where", 1)
  if (conditions > MAX_CONDITIONS) report("where", `must have at most ${MAX_CONDITIONS} conditions`)
  if (values > MAX_VALUES) report("where", `must have at most ${MAX_VALUES} values`)
  return where
}

function parseInclude(
  schema: ParsedSchema,
  entity: ParsedEntity,
  input: unknown,
  path: string,
  depth: number,
  report: Report,
): Include[] {
  if (!isObject(input)) return (report(path, "must be an object"), [])
  if (depth > MAX_INCLUDE_DEPTH) return (report(path, `is nested more than ${MAX_INCLUDE_DEPTH} levels deep`), [])
  return Object.entries(input).flatMap(([key, value]): Include[] => {
    const at = `${path}.${key}`
    const field = entity.fields.get(key)
    if (field?.type === "blocks" || field?.type === "media")
      return value === true ? [{ field, nested: [] }] : (report(at, "must be true"), [])
    if (field?.type !== "relation") return (report(at, "isn't a relation, blocks or media field"), [])
    const target = schema.entities.get(field.to)!
    if (value === true) return [{ field, target, nested: [] }]
    if (!isObject(value)) return (report(at, "must be true or { include }"), [])
    for (const option of Object.keys(value)) if (option !== "include") report(`${at}.${option}`, "is not a known option")
    return [{ field, target, nested: parseInclude(schema, target, value.include ?? {}, `${at}.include`, depth + 1, report) }]
  })
}

function parseOrder(entity: ParsedEntity, input: unknown, report: Report): Order[] {
  return (Array.isArray(input) ? input : [input]).flatMap((item): Order[] => {
    if (!isObject(item)) return (report("orderBy", "must be an object or a list of objects"), [])
    return Object.entries(item).flatMap(([column, direction]): Order[] => {
      const path = `orderBy.${column}`
      const field = entity.fields.get(column)
      const sortable = SYSTEM_COLUMNS.has(column) || (field && valueType(field) !== "other")
      if (!sortable) return (report(path, "can't be sorted by"), [])
      if (direction !== "asc" && direction !== "desc") return (report(path, 'must be "asc" or "desc"'), [])
      return [{ column, direction }]
    })
  })
}

function valueType(field: ParsedField): ValueType {
  if (isManyRelation(field)) return "other"
  if (field.type === "text" || field.type === "slug" || field.type === "select") return "text"
  return field.type === "number" || field.type === "boolean" || field.type === "date" ? field.type : "other"
}

function readOperand(type: ValueType, value: unknown): unknown {
  if (type === "text") return isStorableText(value) ? value : undefined
  if (type === "number") return Number.isFinite(value) ? value : undefined
  if (type === "boolean") return typeof value === "boolean" ? value : undefined
  return normalizeDate(value)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
}
