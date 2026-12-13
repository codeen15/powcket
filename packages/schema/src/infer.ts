import type { BlocksField, EntityDef, NumberField, RelationField, SchemaDef, SelectField } from "./define.ts"

export type Stage = "draft" | "published"
export type Ref = { id: string }
export type RefInput = string | Ref
/** A file, as `include` gives it. */
export type MediaFile = {
  id: string
  url: string
  /** The name it was uploaded with. */
  name: string
  /** Such as "image/png". */
  type: string
  /** In bytes. */
  size: number
  /** Null if it isn't a picture, or one whose size couldn't be read. */
  width: number | null
  height: number | null
  /** Describes a picture to people who can't see it. "" if nobody wrote one. */
  alt: string
}
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
export type RichText = { type: "doc"; content?: JsonValue[] }
export type System = { id: string; version: number; createdAt: string; updatedAt: string; publishedAt: string | null }
export type UpdatedBy = { kind: "user" | "token"; name: string }
/** What only a draft knows: who saved it last, and which version of it is live. */
export type DraftSystem = { publishedVersion: number | null; updatedBy: UpdatedBy | null }

export type Simplify<T> = { [K in keyof T]: T[K] } & {}
type BlocksOf<S extends SchemaDef> = NonNullable<S["blocks"]>

/** Drafts may be incomplete, so only published content can promise a required value. */
type Nullable<F, St extends Stage, T> = St extends "draft" ? T | null : F extends { required: true } ? T : T | null

type ScalarOut<F> = F extends SelectField
  ? F["options"][number]
  : F extends NumberField
    ? number
    : F extends { type: "boolean" }
      ? boolean
      : F extends { type: "richtext" }
        ? RichText
        : F extends { type: "json" }
          ? JsonValue
          : string

type SubInclude<I> = I extends { include: infer X } ? X : {}

/** One result per possible include, for includes that are only sometimes asked for. */
type EntryFor<S extends SchemaDef, E extends EntityDef, St extends Stage, I> = I extends unknown
  ? Entry<S, E, St, I>
  : never

type Related<S extends SchemaDef, F extends RelationField, St extends Stage, I> = F["to"] extends keyof S["collections"]
  ? EntryFor<S, S["collections"][F["to"]], St, SubInclude<I>>
  : never

type RelationOut<S extends SchemaDef, F extends RelationField, St extends Stage, I> = undefined extends I
  ? Included<S, F, St, Exclude<I, undefined>> | Included<S, F, St, false>
  : Included<S, F, St, I>

type Included<S extends SchemaDef, F extends RelationField, St extends Stage, I> = [I] extends [true | object]
  ? F extends { many: true }
    ? Related<S, F, St, I>[]
    : Related<S, F, St, I> | null // the target may be deleted or unpublished, even when required
  : F extends { many: true }
    ? Ref[]
    : Nullable<F, St, Ref>

/** The file may be deleted, so an included one can be null even when required. */
type MediaOut<F, St extends Stage, I> = undefined extends I
  ? MediaOut<F, St, Exclude<I, undefined>> | Nullable<F, St, Ref>
  : [I] extends [true]
    ? MediaFile | null
    : Nullable<F, St, Ref>

// N is a naked type parameter, so a union of names becomes a union of items.
type BlockItem<S extends SchemaDef, N, St extends Stage, I> = N extends keyof BlocksOf<S>
  ? Simplify<
      { id: string; type: N } & {
        [K in keyof BlocksOf<S>[N]["fields"]]: FieldOut<S, BlocksOf<S>[N]["fields"][K], St, I>
      }
    >
  : never

type FieldOut<S extends SchemaDef, F, St extends Stage, I> = F extends RelationField
  ? RelationOut<S, F, St, I>
  : F extends BlocksField
    ? BlockItem<S, F["allow"][number], St, I>[]
    : F extends { type: "media" }
      ? MediaOut<F, St, I>
      : Nullable<F, St, ScalarOut<F>>

/** An entry as the API returns it. `I` is the `include` that was asked for. */
export type Entry<S extends SchemaDef, E extends EntityDef, St extends Stage = "published", I = {}> = Simplify<
  System &
    (St extends "draft" ? DraftSystem : {}) & {
      [K in keyof E["fields"]]: FieldOut<S, E["fields"][K], St, K extends keyof I ? I[K] : false>
    }
>

type BlockInput<S extends SchemaDef, N> = N extends keyof BlocksOf<S>
  ? Simplify<
      { type: N; id?: string } & {
        -readonly [K in keyof BlocksOf<S>[N]["fields"]]?: FieldIn<S, BlocksOf<S>[N]["fields"][K]> | null
      }
    >
  : never

type FieldIn<S extends SchemaDef, F> = F extends RelationField
  ? F extends { many: true }
    ? readonly RefInput[]
    : RefInput
  : F extends BlocksField
    ? readonly BlockInput<S, F["allow"][number]>[]
    : F extends { type: "media" }
      ? RefInput
      : F extends { type: "date" }
        ? string | Date
        : ScalarOut<F>

/** What `create` and `update` accept. `null` clears a field, and missing fields are left alone. */
export type EntryInput<S extends SchemaDef, E extends EntityDef> = {
  -readonly [K in keyof E["fields"]]?: FieldIn<S, E["fields"][K]> | null
}
