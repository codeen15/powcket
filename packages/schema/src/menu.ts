import type { MenuGroup, SchemaDef } from "./define.ts"

/** A schema's menu groups with items as ids, so that renaming a type doesn't count as a change. Leaves out types that `has` refuses. */
export function menuById(schema: SchemaDef, has: (id: string) => boolean = () => true): MenuGroup[] {
  const idOf = (name: string) =>
    [schema.collections, schema.singletons ?? {}].flatMap((types) => (Object.hasOwn(types, name) ? [types[name]!.id ?? name] : []))
  return keepItems((schema.menu ?? []).map((group) => ({ ...group, items: group.items.flatMap(idOf) })), has)
}

/** The groups without the items that `has` refuses. A group stays when it has none left. */
export function keepItems(menu: readonly MenuGroup[], has: (id: string) => boolean): MenuGroup[] {
  return menu.map((group) => ({ ...group, items: group.items.filter(has) }))
}

export function sameMenu(a: readonly MenuGroup[], b: readonly MenuGroup[]): boolean {
  const text = (menu: readonly MenuGroup[]) => JSON.stringify(menu.map(({ label, icon, items }) => [label, icon, items]))
  return text(a) === text(b)
}
