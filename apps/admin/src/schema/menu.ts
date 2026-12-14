import type { EntityDef, SchemaDef } from "@powcket/schema"

export type MenuType = { kind: "collection" | "singleton"; name: string; def: EntityDef }
export type MenuSections = {
  groups: { label: string; icon?: string | undefined; types: MenuType[] }[]
  /** The types in no group. */
  collections: MenuType[]
  singletons: MenuType[]
}

/**
 * Every collection and singleton in the order of the left menu. Each is there exactly once, even if a group names one
 * that doesn't exist or is already in another group.
 */
export function menuSections(schema: SchemaDef): MenuSections {
  const left = new Map<string, MenuType>()
  for (const [name, def] of Object.entries(schema.collections ?? {})) left.set(name, { kind: "collection", name, def })
  for (const [name, def] of Object.entries(schema.singletons ?? {})) left.set(name, { kind: "singleton", name, def })
  const take = (name: string) => {
    const type = left.get(name)
    left.delete(name)
    return type ?? []
  }
  const groups = (schema.menu ?? []).map(({ label, icon, items }) => ({ label, icon, types: items.flatMap(take) }))
  const rest = [...left.values()]
  return { groups, collections: rest.filter(({ kind }) => kind === "collection"), singletons: rest.filter(({ kind }) => kind === "singleton") }
}
