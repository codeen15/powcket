import type { SchemaDef } from "./define.ts"

type IdPrefix = "c" | "s" | "b" | "f"

const ID_CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789"

/** Gives everything without an id a new one. `added` lists where. Tolerates schemas that aren't valid yet. */
export function fillMissingIds(schema: SchemaDef): { schema: SchemaDef; added: string[] } {
  const added: string[] = []
  const filled = structuredClone(schema) as Record<string, any>

  const fill = (group: unknown, path: string, prefix: IdPrefix, taken: Set<string>) => {
    if (!isObject(group)) return
    for (const item of Object.values(group)) if (isObject(item) && typeof item.id === "string") taken.add(item.id)
    for (const [name, item] of Object.entries(group)) {
      if (!isObject(item)) continue
      if (item.id === undefined) {
        group[name] = { ...item, id: newId(prefix, taken) }
        added.push(`${path}.${name}`)
      }
      if (prefix !== "f") fill(item.fields, `${path}.${name}.fields`, "f", new Set())
    }
  }
  const taken = new Set<string>()
  fill(filled.collections, "collections", "c", taken)
  fill(filled.singletons, "singletons", "s", taken)
  fill(filled.blocks, "blocks", "b", taken)
  return { schema: filled as SchemaDef, added }
}

/** A new id such as `f_x81k2q`, not in `taken`. Adds it to `taken`. */
export function newId(prefix: IdPrefix, taken: Set<string>): string {
  for (;;) {
    const id = `${prefix}_${randomCharacters(6)}`
    if (taken.has(id)) continue
    taken.add(id)
    return id
  }
}

/** Random lowercase letters and digits. */
export function randomCharacters(length: number): string {
  const bytes = crypto.getRandomValues(new Uint32Array(length))
  return Array.from(bytes, (byte) => ID_CHARACTERS[byte % ID_CHARACTERS.length]).join("")
}

function isObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
