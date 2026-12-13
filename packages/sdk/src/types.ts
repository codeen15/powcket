import type {
  BlocksField,
  EntityDef,
  Entry,
  EntryInput,
  RelationField,
  SchemaDef,
  SelectField,
  Stage,
} from "@powcket/schema"

type Equality<T> = { eq?: T | null; ne?: T | null; isNull?: boolean }
type Ordered<T> = Equality<T> & { in?: readonly T[]; notIn?: readonly T[]; gt?: T; gte?: T; lt?: T; lte?: T }
/** `contains` and `startsWith` ignore the case of A-Z. */
type Text<T> = Ordered<T> & { contains?: string; startsWith?: string }
type DateValue = string | Date

type FieldWhere<S extends SchemaDef, F> = F extends RelationField
  ? F["to"] extends keyof S["collections"]
    ? Where<S, S["collections"][F["to"]]> | (F extends { many: true } ? never : string | null)
    : never
  : F extends SelectField
    ? F["options"][number] | null | Text<F["options"][number]>
    : F extends { type: "text" | "slug" }
      ? string | null | Text<string>
      : F extends { type: "number" }
        ? number | null | Ordered<number>
        : F extends { type: "boolean" }
          ? boolean | null | Equality<boolean>
          : F extends { type: "date" }
            ? DateValue | null | Ordered<DateValue>
            : { isNull: boolean }

export type Where<S extends SchemaDef, E extends EntityDef> = {
  [K in keyof E["fields"]]?: FieldWhere<S, E["fields"][K]>
} & {
  id?: string | Text<string>
  createdAt?: DateValue | Ordered<DateValue>
  updatedAt?: DateValue | Ordered<DateValue>
  publishedAt?: DateValue | null | Ordered<DateValue>
  AND?: readonly Where<S, E>[]
  OR?: readonly Where<S, E>[]
  NOT?: Where<S, E>
}

export type Include<S extends SchemaDef, E extends EntityDef> = {
  [K in keyof E["fields"] as E["fields"][K] extends RelationField | BlocksField | { type: "media" }
    ? K
    : never]?: E["fields"][K] extends RelationField
    ? true | { include: Include<S, S["collections"][E["fields"][K]["to"]]> }
    : true
}

type Direction = "asc" | "desc"
export type OrderBy<E extends EntityDef> = {
  [K in keyof E["fields"] as E["fields"][K] extends { type: "text" | "slug" | "select" | "number" | "boolean" | "date" }
    ? K
    : never]?: Direction
} & { id?: Direction; createdAt?: Direction; updatedAt?: Direction; publishedAt?: Direction }

export type FindQuery<S extends SchemaDef, E extends EntityDef> = {
  where?: Where<S, E>
  /** Replaces references with the content they point to. */
  include?: Include<S, E>
  orderBy?: OrderBy<E> | readonly OrderBy<E>[]
  /** From 1 to 500. Defaults to 50. */
  limit?: number
  offset?: number
  /** Defaults to "published". */
  stage?: Stage
}
export type CountQuery<S extends SchemaDef, E extends EntityDef> = Pick<FindQuery<S, E>, "where" | "stage">
export type GetQuery<S extends SchemaDef, E extends EntityDef> = Pick<FindQuery<S, E>, "include" | "stage">

/** The type of an option, or `Default` if it's missing. An option that is only sometimes given can be either. */
type OptionOf<Q, K extends string, Default> = K extends keyof Q
  ? Exclude<Q[K], undefined> | (undefined extends Q[K] ? Default : never)
  : Default
type StageOf<Q> = Extract<OptionOf<Q, "stage", "published">, Stage>
type ResultFor<S extends SchemaDef, E extends EntityDef, St extends Stage, I> = I extends unknown
  ? Entry<S, E, St, I>
  : never
type Result<S extends SchemaDef, E extends EntityDef, Q> = ResultFor<S, E, StageOf<Q>, OptionOf<Q, "include", {}>>

/** `version` is the version of the draft you based the change on. If someone saved since, the call fails with the code "stale". */
export type WriteOptions = { version?: number }

/** For a singleton the options are left out, or have a version. An empty object can't be told from an entry id. */
export type SingletonWriteOptions = { version: number }

export interface Collection<S extends SchemaDef, E extends EntityDef> {
  find<const Q extends FindQuery<S, E> = {}>(query?: Q): Promise<Result<S, E, Q>[]>
  /** Returns the first match, or null. */
  findOne<const Q extends FindQuery<S, E> = {}>(query?: Q): Promise<Result<S, E, Q> | null>
  count(query?: CountQuery<S, E>): Promise<number>
  /** Creates a draft. It stays hidden from published reads until you call `publish`. */
  create(data: EntryInput<S, E>): Promise<Entry<S, E, "draft">>
  /** Changes the given fields of the draft. The published version stays as it is. */
  update(id: string, data: EntryInput<S, E>, options?: WriteOptions): Promise<Entry<S, E, "draft">>
  /** Deletes the draft and the published version. */
  delete(id: string): Promise<void>
  publish(id: string, options?: WriteOptions): Promise<Entry<S, E, "published">>
  unpublish(id: string): Promise<Entry<S, E, "draft">>
}

export interface Singleton<S extends SchemaDef, E extends EntityDef> {
  /** Returns null if nothing has been published, or written when reading the draft. */
  get<const Q extends GetQuery<S, E> = {}>(query?: Q): Promise<Result<S, E, Q> | null>
  update(data: EntryInput<S, E>, options?: SingletonWriteOptions): Promise<Entry<S, E, "draft">>
  publish(): Promise<Entry<S, E, "published">>
  publish(options: SingletonWriteOptions): Promise<Entry<S, E, "published">>
  unpublish(): Promise<Entry<S, E, "draft">>
}

export type Client<S extends SchemaDef> = {
  readonly [K in keyof S["collections"]]: Collection<S, S["collections"][K]>
} & {
  readonly [K in keyof NonNullable<S["singletons"]>]: Singleton<S, NonNullable<S["singletons"]>[K]>
}
