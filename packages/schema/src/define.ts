type Common = {
  /** Stable id, so renaming keeps existing content. Never change it by hand. */
  id?: string
  /** What the admin shows instead of the name. */
  label?: string
  /** Enforced when an entry is published. Drafts may be incomplete. */
  required?: boolean
}

export type TextField = Common & { type: "text"; unique?: boolean }
export type SlugField = Common & { type: "slug"; from?: string }
export type NumberField = Common & { type: "number"; unique?: boolean }
export type PlainField = Common & { type: "richtext" | "boolean" | "date" | "media" | "json" }
export type SelectField = Common & { type: "select"; options: readonly string[] }
export type RelationField = Common & { type: "relation"; to: string; many?: boolean }
export type BlocksField = Common & { type: "blocks"; allow: readonly string[] }

export type SimpleField = TextField | SlugField | NumberField | PlainField | SelectField | RelationField
export type Field = SimpleField | BlocksField

export type EntityDef = {
  id?: string
  label?: string
  icon?: string
  previewUrl?: string
  fields: Readonly<Record<string, Field>>
}

export type BlockDef = {
  id?: string
  label?: string
  icon?: string
  fields: Readonly<Record<string, SimpleField>>
}

export type SchemaDef = {
  /** Set by `powcket pull`: the newest live edit this file includes. Never change it by hand. */
  pulledRevision?: string
  collections: Readonly<Record<string, EntityDef>>
  singletons?: Readonly<Record<string, EntityDef>>
  blocks?: Readonly<Record<string, BlockDef>>
}

/** Returns the schema unchanged, keeping its exact type for the SDK. */
export function defineSchema<const S extends SchemaDef>(schema: S): S {
  return schema
}
