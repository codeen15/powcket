import type { BlockDef } from "@powcket/schema"

/** One item of a blocks field, the way the API sends and takes it: the block type, an id kept for good, and its fields. */
export type BlockItem = { id: string; type: string } & Record<string, unknown>

/** A stored value as a list of blocks. Anything that is not a list (null for an empty field) is no blocks. */
export function itemsOf(value: unknown): BlockItem[] {
  return Array.isArray(value) ? (value as BlockItem[]) : []
}

/**
 * A new random id (RFC 4122 version 4). `crypto.randomUUID` only exists in secure contexts, and people may use the
 * admin over plain HTTP on a local network address, so without it the id is built from `crypto.getRandomValues`.
 */
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40 // version 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80 // variant 10
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** A new list with an empty block of `type`, with a new id, at `at` (the end if not given). */
export function addBlock(items: readonly BlockItem[], type: string, at: number = items.length): BlockItem[] {
  const next = items.slice()
  next.splice(Math.max(0, Math.min(at, items.length)), 0, { id: newId(), type })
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
  next.splice(index + 1, 0, { ...structuredClone(original), id: newId() })
  return next
}

/** A new list without the block at `index`. */
export function removeBlock(items: readonly BlockItem[], index: number): BlockItem[] {
  const next = items.slice()
  next.splice(index, 1)
  return next
}

/** A field a block's type no longer has, found on one of its blocks. */
export type RemovedField = { type: string; field: string }

/**
 * A blocks value without the fields each block's type no longer has, so the server does not refuse it. `id` and `type`
 * always stay. A block whose type is gone or not allowed is left as it is: its card says so. Blocks that lose nothing
 * stay the same objects, and when nothing is removed the value given comes back.
 */
export function stripRemovedFields(value: unknown, allow: readonly string[], defs: Readonly<Record<string, BlockDef>>): { value: unknown; dropped: RemovedField[] } {
  if (!Array.isArray(value)) return { value, dropped: [] }
  const dropped: RemovedField[] = []
  let changed = false
  const next = (value as BlockItem[]).map((item) => {
    const def = item !== null && typeof item === "object" && allow.includes(item.type) ? defs[item.type] : undefined
    if (!def) return item
    const gone = Object.keys(item).filter((key) => key !== "id" && key !== "type" && !(key in def.fields))
    if (gone.length === 0) return item
    changed = true
    const kept: BlockItem = { ...item }
    for (const field of gone) {
      delete kept[field]
      dropped.push({ type: item.type, field })
    }
    return kept
  })
  return changed ? { value: next, dropped } : { value, dropped }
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
