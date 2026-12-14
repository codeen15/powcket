import type { MenuGroup, SchemaDef } from "@powcket/schema"

/**
 * The builder's operations on the menu groups. As in `draft.ts`, each takes a schema and returns a new one. Groups have
 * no id, so `at` is a group's place in the list. A schema without groups has no `menu` at all.
 */

/** Adds a group at the end. The types in it leave the group they were in. */
export function addGroup(schema: SchemaDef, label: string, items: readonly string[] = []): SchemaDef {
  const groups = schema.menu ?? []
  return placeTypes(withMenu(schema, [...groups, { label: label.trim(), items: [] }]), items, groups.length)
}

/** Changes a group's name or icon. An icon of `undefined` is the default one. What is left out stays as it is. */
export function setGroup(schema: SchemaDef, at: number, settings: { label?: string; icon?: string | undefined }): SchemaDef {
  return changeGroup(schema, at, (group) => {
    const { icon, ...changed } = { ...group, ...settings }
    return icon === undefined ? changed : { ...changed, icon }
  })
}

/** Removes a group. Its types stay, in no group. */
export function deleteGroup(schema: SchemaDef, at: number): SchemaDef {
  return withMenu(schema, (schema.menu ?? []).filter((_, index) => index !== at))
}

export function moveGroup(schema: SchemaDef, at: number, to: number): SchemaDef {
  return withMenu(schema, moved(schema.menu ?? [], at, to))
}

/** Takes types out of the groups they are in, and puts them at the end of group `at`, or in none when it is null. */
export function placeTypes(schema: SchemaDef, names: readonly string[], at: number | null): SchemaDef {
  const groups = (schema.menu ?? []).map((group, index) => {
    const others = group.items.filter((name) => !names.includes(name))
    return { ...group, items: index === at ? [...others, ...names] : others }
  })
  return withMenu(schema, groups)
}

/** Puts a type at another place in its group. */
export function moveType(schema: SchemaDef, at: number, name: string, to: number): SchemaDef {
  return changeGroup(schema, at, (group) => ({ ...group, items: moved(group.items, group.items.indexOf(name), to) }))
}

/** The place in the list of the group a type is in, or null. */
export function groupOf(schema: SchemaDef, name: string): number | null {
  const at = (schema.menu ?? []).findIndex((group) => group.items.includes(name))
  return at === -1 ? null : at
}

function changeGroup(schema: SchemaDef, at: number, change: (group: MenuGroup) => MenuGroup): SchemaDef {
  return withMenu(schema, (schema.menu ?? []).map((group, index) => (index === at ? change(group) : group)))
}

function withMenu(schema: SchemaDef, menu: readonly MenuGroup[]): SchemaDef {
  if (menu.length > 0) return { ...schema, menu }
  const { menu: _none, ...rest } = schema
  return rest
}

function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const others = list.filter((_, index) => index !== from)
  return list[from] === undefined ? others : others.toSpliced(to, 0, list[from])
}
