import type { BlockDef } from "@powcket/schema"

/** One item of a blocks field, the way the API sends and takes it: the block type, an id kept for good, and its fields. */
export type BlockItem = { id: string; type: string } & Record<string, unknown>

/** A stored value as a list of blocks. Anything that is not a list (null for an empty field) is no blocks. */
export function itemsOf(value: unknown): BlockItem[] {
  return Array.isArray(value) ? (value as BlockItem[]) : []
}

/** A new list with an empty block of `type`, with a new id, at `at` (the end if not given). */
export function addBlock(items: readonly BlockItem[], type: string, at: number = items.length): BlockItem[] {
  const next = items.slice()
  next.splice(Math.max(0, Math.min(at, items.length)), 0, { id: crypto.randomUUID(), type })
  return next
}

/** A new list with the block at `from` moved to `to`. A place outside the list leaves the order as it is. */
export function moveBlock(items: readonly BlockItem[], from: number, to: number): BlockItem[] {
  const next = items.slice()
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || from === to) return next
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next
}

/** A new list with a copy of the block at `index`, with a new id, right after it. Nested values are copied too. */
export function duplicateBlock(items: readonly BlockItem[], index: number): BlockItem[] {
  const original = items[index]
  const next = items.slice()
  if (!original) return next
  next.splice(index + 1, 0, { ...structuredClone(original), id: crypto.randomUUID() })
  return next
}

/** A new list without the block at `index`. */
export function removeBlock(items: readonly BlockItem[], index: number): BlockItem[] {
  const next = items.slice()
  next.splice(index, 1)
  return next
}

/** What a folded block shows: its first text field with something in it, on one line. Null if there is none. */
export function summaryOf(block: BlockDef, item: BlockItem): string | null {
  for (const [name, field] of Object.entries(block.fields)) {
    if (field.type !== "text") continue
    const value = item[name]
    if (typeof value !== "string") continue
    const line = value.replace(/\s+/g, " ").trim()
    if (line !== "") return line
  }
  return null
}
