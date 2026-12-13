import { afterEach, describe, expect, it, vi } from "vitest"
import type { BlockDef, EntityDef } from "@powcket/schema"
import { addBlock, duplicateBlock, itemsOf, moveBlock, newId, removeBlock, stripRemovedFields, summaryOf, type BlockItem } from "../src/blocks/blocks.ts"
import { issuesByField } from "../src/editor/useEntryEditor.ts"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** An RFC 4122 version 4 id: version nibble 4, variant bits 10. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const a: BlockItem = { id: "a", type: "hero", heading: "Hello" }
const b: BlockItem = { id: "b", type: "richText" }
const c: BlockItem = { id: "c", type: "callToAction", label: "Go" }
const d: BlockItem = { id: "d", type: "latestNews", count: 3 }
const list = [a, b, c, d]
const ids = (items: BlockItem[]) => items.map((item) => item.id)

describe("addBlock", () => {
  it("adds a block with a new id at the end, leaving the list it was given alone", () => {
    const next = addBlock(list, "hero")
    expect(next).not.toBe(list)
    expect(ids(list)).toEqual(["a", "b", "c", "d"])
    expect(next).toHaveLength(5)
    expect(next.slice(0, 4)).toEqual(list)
    expect(next[4]).toEqual({ id: expect.stringMatching(UUID), type: "hero" })
  })

  it("adds at a place when given one, keeping the other items as they were", () => {
    const next = addBlock(list, "quote", 1)
    expect(next[1]?.type).toBe("quote")
    expect(next[0]).toBe(a)
    expect(next[2]).toBe(b)
    expect(new Set(ids(next)).size).toBe(5)
  })

  it("gives every new block its own id", () => {
    const one = addBlock([], "hero")
    const two = addBlock(one, "hero")
    expect(two[0]!.id).not.toBe(two[1]!.id)
  })
})

describe("moveBlock", () => {
  it("moves a block down, keeping ids and item objects", () => {
    const next = moveBlock(list, 0, 2)
    expect(ids(next)).toEqual(["b", "c", "a", "d"])
    expect(next[2]).toBe(a)
    expect(ids(list)).toEqual(["a", "b", "c", "d"])
  })

  it("moves a block up", () => {
    expect(ids(moveBlock(list, 3, 1))).toEqual(["a", "d", "b", "c"])
  })

  it("returns an equal new list for a move to the same place or out of range", () => {
    expect(ids(moveBlock(list, 2, 2))).toEqual(["a", "b", "c", "d"])
    expect(ids(moveBlock(list, 0, -1))).toEqual(["a", "b", "c", "d"])
    expect(ids(moveBlock(list, 3, 4))).toEqual(["a", "b", "c", "d"])
    expect(moveBlock(list, 2, 2)).not.toBe(list)
  })
})

describe("duplicateBlock", () => {
  it("puts a copy with a new id right after the original", () => {
    const next = duplicateBlock(list, 0)
    expect(ids(next).slice(0, 1)).toEqual(["a"])
    expect(next[1]).toEqual({ ...a, id: expect.stringMatching(UUID) })
    expect(next[1]!.id).not.toBe("a")
    expect(ids(next).slice(2)).toEqual(["b", "c", "d"])
  })

  it("copies nested values, so changing the copy cannot reach the original", () => {
    const rich: BlockItem = { id: "r", type: "richText", text: { type: "doc", content: [{ type: "paragraph" }] } }
    const next = duplicateBlock([rich], 0)
    expect(next[1]!.text).toEqual(rich.text)
    expect(next[1]!.text).not.toBe(rich.text)
  })
})

describe("removeBlock", () => {
  it("takes the block out and keeps the rest in order", () => {
    const next = removeBlock(list, 1)
    expect(ids(next)).toEqual(["a", "c", "d"])
    expect(next[0]).toBe(a)
    expect(ids(list)).toEqual(["a", "b", "c", "d"])
  })
})

describe("summaryOf", () => {
  const hero: BlockDef = { fields: { image: { type: "media" }, heading: { type: "text" }, subheading: { type: "text" } } }

  it("is the first text field with something in it, on one line", () => {
    expect(summaryOf(hero, { id: "h", type: "hero", heading: "Faster internet,\n  no contract" })).toBe("Faster internet, no contract")
    expect(summaryOf(hero, { id: "h", type: "hero", heading: "  ", subheading: "Second" })).toBe("Second")
  })

  it("is null when no text field has text", () => {
    expect(summaryOf(hero, { id: "h", type: "hero", image: { id: "m1" } })).toBeNull()
    expect(summaryOf({ fields: { count: { type: "number" } } }, { id: "n", type: "latestNews", count: 3 })).toBeNull()
  })
})

describe("itemsOf", () => {
  it("reads a stored value as a list of blocks", () => {
    expect(itemsOf(null)).toEqual([])
    expect(itemsOf(undefined)).toEqual([])
    expect(itemsOf("nope")).toEqual([])
    expect(itemsOf(list)).toBe(list)
  })
})

describe("issues inside blocks", () => {
  const values = { title: "", body: [a, b, { id: "x", type: "callToAction" }], tags: [] }
  const entity: EntityDef = {
    fields: { title: { type: "text" }, body: { type: "blocks", allow: ["hero", "richText", "callToAction"] }, tags: { type: "relation", to: "tags", many: true } },
  }

  it("name the block's place, its type and the inner field", () => {
    expect(
      issuesByField(
        [
          { path: "body.2.label", message: "is required" },
          { path: "body.0.heading", message: "must be text without NUL characters" },
        ],
        entity,
        values,
      ),
    ).toEqual({
      body: ["Block 3 (Call to action), Label: needs a value before publishing.", "Block 1 (Hero), Heading: must be text without NUL characters."],
    })
  })

  it("name the block alone when the issue is about the whole block", () => {
    expect(issuesByField([{ path: "body.1", message: "must be a block" }], entity, values)).toEqual({ body: ["Block 2 (Rich text): must be a block."] })
    expect(issuesByField([{ path: "body.5.label", message: "is required" }], entity, values)).toEqual({ body: ["Block 6, Label: needs a value before publishing."] })
  })

  it("leave a list that is not blocks alone", () => {
    expect(issuesByField([{ path: "tags.1", message: "must be an entry id" }], entity, values)).toEqual({ tags: ["This field must be an entry id."] })
  })

  it("keep the wording for a field's own issues", () => {
    expect(issuesByField([{ path: "title", message: "is required" }, { path: "body", message: "must be a list of blocks" }], entity, values)).toEqual({
      title: ["Needs a value before publishing."],
      body: ["This field must be a list of blocks."],
    })
  })

  it("still leave out fields the schema no longer has, but not a block's field", () => {
    expect(
      issuesByField(
        [
          { path: "summary", message: 'there is no field named "summary"' },
          { path: "body.0.tagline", message: 'there is no field named "tagline"' },
        ],
        entity,
        values,
      ),
    ).toEqual({ body: ['Block 1 (Hero), Tagline: there is no field named "tagline".'] })
  })
})

describe("newId", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("is a version 4 id", () => {
    expect(newId()).toMatch(UUID_V4)
  })

  // Over plain HTTP on an address other than localhost the page is not a secure context, and crypto.randomUUID is missing.
  it("still makes unique version 4 ids where crypto.randomUUID is missing", () => {
    const getRandomValues = crypto.getRandomValues.bind(crypto)
    vi.stubGlobal("crypto", { getRandomValues })
    expect("randomUUID" in crypto).toBe(false)
    const made = Array.from({ length: 500 }, () => newId())
    for (const id of made) expect(id).toMatch(UUID_V4)
    expect(new Set(made).size).toBe(made.length)
    // Add block and Duplicate use it too.
    expect(addBlock([], "hero")[0]!.id).toMatch(UUID_V4)
    expect(duplicateBlock([a], 0)[1]!.id).toMatch(UUID_V4)
  })
})

describe("stripRemovedFields", () => {
  const defs: Record<string, BlockDef> = {
    hero: { fields: { heading: { type: "text" } } },
    richText: { fields: { text: { type: "richtext" } } },
  }
  const allow = ["hero", "richText"]

  it("takes out fields a block no longer has, keeping id and type, and says which", () => {
    const hero: BlockItem = { id: "h", type: "hero", heading: "Hi", subtitle: "Gone", tagline: "Also gone" }
    const rich: BlockItem = { id: "r", type: "richText", text: null }
    const { value, dropped } = stripRemovedFields([hero, rich], allow, defs)
    expect(value).toEqual([{ id: "h", type: "hero", heading: "Hi" }, rich])
    expect((value as BlockItem[])[1]).toBe(rich)
    expect(dropped).toEqual([
      { type: "hero", field: "subtitle" },
      { type: "hero", field: "tagline" },
    ])
  })

  it("gives back the same list when nothing was removed", () => {
    const items = [{ id: "h", type: "hero", heading: "Hi" }]
    expect(stripRemovedFields(items, allow, defs)).toEqual({ value: items, dropped: [] })
    expect(stripRemovedFields(items, allow, defs).value).toBe(items)
    expect(stripRemovedFields(null, allow, defs)).toEqual({ value: null, dropped: [] })
  })

  it("leaves blocks of a type that is gone or not allowed as they are", () => {
    const quote: BlockItem = { id: "q", type: "quote", text: "Hi", by: "Ada" }
    const notAllowed: BlockItem = { id: "t", type: "richText", text: null, old: 1 }
    const { value, dropped } = stripRemovedFields([quote, notAllowed], ["hero"], defs)
    expect(value).toEqual([quote, notAllowed])
    expect(dropped).toEqual([])
  })
})
