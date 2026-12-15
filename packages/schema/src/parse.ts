import { z } from "zod"
import type { BlockDef, BlocksField, EntityDef, Field, MenuGroup, RelationField, SchemaDef, SimpleField } from "./define.ts"
import { menuById } from "./menu.ts"
import { previewProblem } from "./preview.ts"

export type Issue = { path: string; message: string }
export type ParsedField = { id: string; name: string } & (
  | Exclude<SimpleField, RelationField>
  | BlocksField
  | (RelationField & { targetId: string })
)
export type ParsedEntity = {
  id: string
  name: string
  kind: "collection" | "singleton"
  label?: string
  icon?: string
  previewUrl?: string
  fields: Map<string, ParsedField>
}
export type ParsedBlock = { id: string; name: string; label?: string; icon?: string; fields: Map<string, ParsedField> }
export type ParsedSchema = {
  entities: Map<string, ParsedEntity>
  blocks: Map<string, ParsedBlock>
  blocksById: Map<string, ParsedBlock>
  /** The menu groups, with items as ids. */
  menu: MenuGroup[]
}

export class SchemaError extends Error {
  readonly issues: Issue[]

  constructor(issues: Issue[]) {
    super(`The schema has ${issues.length} problem(s):\n${issues.map((i) => `  ${i.path}: ${i.message}`).join("\n")}`)
    this.name = "SchemaError"
    this.issues = issues
  }
}

/** Text the admin and the CLI show. A terminal runs what a control character starts, so none can be in it. */
const shown = () => z.string().regex(/^[^\u0000-\u001f\u007f-\u009f]*$/, "can't have control characters")
const label = shown().min(1).max(60).optional()
const common = { id: z.string().optional(), label, required: z.boolean().optional() }
const unique = z.boolean().optional()
const simpleFields = [
  z.strictObject({ ...common, type: z.literal("text"), unique }),
  z.strictObject({ ...common, type: z.literal("slug"), from: z.string().optional() }),
  z.strictObject({ ...common, type: z.literal("number"), unique }),
  z.strictObject({ ...common, type: z.literal(["richtext", "boolean", "date", "media", "json"]) }),
  z.strictObject({ ...common, type: z.literal("select"), options: z.array(z.string().min(1)).min(1) }),
  z.strictObject({ ...common, type: z.literal("relation"), to: z.string(), many: z.boolean().optional() }),
] as const
const blocksField = z.strictObject({ ...common, type: z.literal("blocks"), allow: z.array(z.string()).min(1) })

const entityShape = z.strictObject({
  id: z.string().optional(),
  label,
  icon: shown().optional(),
  previewUrl: z.string().optional(),
  fields: z.record(z.string(), z.discriminatedUnion("type", [...simpleFields, blocksField])),
})
const blockShape = z.strictObject({
  id: z.string().optional(),
  label,
  icon: shown().optional(),
  fields: z.record(z.string(), z.discriminatedUnion("type", simpleFields)),
})
const schemaShape = z.strictObject({
  pulledRevision: z.string().regex(/^r_[a-z0-9]{4,32}$/).optional(),
  collections: z.record(z.string(), entityShape),
  singletons: z.record(z.string(), entityShape).optional(),
  blocks: z.record(z.string(), blockShape).optional(),
  menu: z.array(z.strictObject({ label: shown().max(60), icon: shown().optional(), items: z.array(z.string()) })).optional(),
})

// Short enough that "<entity>__<field>" fits Postgres's 63-byte limit on names.
const NAME = /^[a-z][a-zA-Z0-9]{0,29}$/
const RESERVED_ENTITIES = new Set(["then", "constructor"])
const POSTGRES_COLUMNS = ["xmin", "xmax", "cmin", "cmax", "ctid", "tableoid"]
const SYSTEM_FIELDS = ["id", "stage", "version", "createdAt", "updatedAt", "publishedAt", "updatedBy", "publishedVersion"]
const RESERVED_FIELDS = new Set([...SYSTEM_FIELDS, ...POSTGRES_COLUMNS, "constructor"])

/** Checks a schema and indexes it for the server. Throws a SchemaError listing every problem. */
export function parseSchema(input: unknown): ParsedSchema {
  const shape = schemaShape.safeParse(input)
  if (!shape.success) throw new SchemaError(shapeIssues(shape.error))

  const schema: SchemaDef = shape.data
  const issues: Issue[] = []
  const report = (path: string, message: string) => void issues.push({ path, message })

  const checkName = (path: string, name: string, reserved: Set<string>, taken: Set<string>) => {
    if (!NAME.test(name)) report(path, "must start with a lowercase letter and use up to 30 letters and digits")
    else if (reserved.has(name)) report(path, "is a reserved name")
    else if (taken.has(name.toLowerCase())) report(path, "differs from another name only by upper and lower case, or repeats it")
    taken.add(name.toLowerCase())
  }
  const checkId = (path: string, id: string | undefined, prefix: string, taken: Set<string>) => {
    if (id === undefined) report(`${path}.id`, "is missing")
    else if (!new RegExp(`^${prefix}_[a-z0-9]{2,16}$`).test(id))
      report(`${path}.id`, `must look like "${prefix}_x81k"`)
    else if (taken.has(id)) report(`${path}.id`, "is already used")
    else taken.add(id)
    return id ?? ""
  }

  const parseFields = (path: string, owner: EntityDef | BlockDef, reserved: Set<string>) => {
    const fields = new Map<string, ParsedField>()
    const names = new Set<string>()
    const ids = new Set<string>()
    for (const [name, field] of Object.entries<Field>(owner.fields)) {
      const at = `${path}.fields.${name}`
      checkName(at, name, reserved, names)
      const id = checkId(at, field.id, "f", ids)
      if (field.type === "relation" && !Object.hasOwn(schema.collections, field.to))
        report(`${at}.to`, `there is no collection named "${field.to}"`)
      if (field.type === "blocks") {
        for (const block of field.allow)
          if (!Object.hasOwn(schema.blocks ?? {}, block)) report(`${at}.allow`, `there is no block named "${block}"`)
      }
      if (field.type === "select" && new Set(field.options).size !== field.options.length)
        report(`${at}.options`, "has the same option twice")
      if (field.type === "slug" && field.from !== undefined) {
        const source = Object.hasOwn(owner.fields, field.from) ? owner.fields[field.from] : undefined
        if (source?.type !== "text") report(`${at}.from`, `there is no text field named "${field.from}"`)
      }
      const named = { ...field, id, name }
      if (named.type !== "relation") fields.set(name, named)
      else fields.set(name, { ...named, targetId: schema.collections[named.to]?.id ?? "" })
    }
    return fields
  }

  const ids = new Set<string>()
  const entityNames = new Set<string>()
  const entities = new Map<string, ParsedEntity>()
  const addEntities = (group: "collections" | "singletons", kind: ParsedEntity["kind"], prefix: string) => {
    for (const [name, def] of Object.entries(schema[group] ?? {})) {
      const path = `${group}.${name}`
      checkName(path, name, RESERVED_ENTITIES, entityNames)
      const id = checkId(path, def.id, prefix, ids)
      const problem = def.previewUrl === undefined ? null : previewProblem(def.previewUrl, def.fields)
      if (problem) report(`${path}.previewUrl`, problem)
      const { label, icon, previewUrl } = def
      entities.set(name, { id, name, kind, label, icon, previewUrl, fields: parseFields(path, def, RESERVED_FIELDS) })
    }
  }
  addEntities("collections", "collection", "c")
  addEntities("singletons", "singleton", "s")

  const blockNames = new Set<string>()
  const blocks = new Map<string, ParsedBlock>()
  for (const [name, def] of Object.entries(schema.blocks ?? {})) {
    const path = `blocks.${name}`
    checkName(path, name, RESERVED_ENTITIES, blockNames)
    const id = checkId(path, def.id, "b", ids)
    blocks.set(name, { id, name, label: def.label, icon: def.icon, fields: parseFields(path, def, new Set([...RESERVED_FIELDS, "type"])) })
  }

  const groupLabels = new Set<string>()
  const groupOf = new Map<string, number>()
  for (const [at, { label, items }] of (schema.menu ?? []).entries()) {
    const path = `menu.${at}`
    const shown = label.trim()
    if (shown === "") report(`${path}.label`, "needs a name")
    else if (groupLabels.has(shown)) report(`${path}.label`, "is the name of another group")
    groupLabels.add(shown)
    for (const name of items) {
      const other = groupOf.get(name)
      if (!entities.has(name)) report(`${path}.items`, `there is no collection or singleton named "${name}"`)
      else if (other === at) report(`${path}.items`, `has "${name}" twice`)
      else if (other !== undefined) report(`${path}.items`, `"${name}" is already in "${schema.menu![other]!.label}"`)
      else groupOf.set(name, at)
    }
  }

  if (issues.length > 0) throw new SchemaError(issues)
  const blocksById = new Map([...blocks.values()].map((block) => [block.id, block]))
  return { entities, blocks, blocksById, menu: menuById(schema) }
}

function shapeIssues(error: z.ZodError): Issue[] {
  return error.issues.flatMap((issue) => {
    const path = issue.path.map(String)
    if (issue.code === "unrecognized_keys")
      return issue.keys.map((key) => ({ path: [...path, key].join("."), message: "is not a known setting" }))
    return [{ path: path.join(".") || "schema", message: issue.message }]
  })
}
