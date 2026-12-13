import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Field, SchemaDef } from "@powcket/schema"
import { schemaQuery } from "../src/api/queries.ts"
import type { BlockItem } from "../src/blocks/blocks.ts"
import { fieldInput, type FieldContext } from "../src/fields/registry.tsx"

const schema: SchemaDef = {
  collections: {
    pages: { fields: { body: { type: "blocks", allow: ["hero", "richText", "callToAction", "latestNews", "picture"] } } },
  },
  blocks: {
    hero: { icon: "flag-banner", fields: { heading: { type: "text", required: true }, image: { type: "media" } } },
    richText: { icon: "text-align-left", fields: { text: { type: "text" } } },
    callToAction: { icon: "cursor-click", fields: { label: { type: "text" }, link: { type: "text" } } },
    latestNews: { icon: "newspaper", fields: { count: { type: "number" } } },
    picture: { icon: "image", fields: { image: { type: "media" }, caption: { type: "text" } } },
    quote: { fields: { text: { type: "text" } } },
  },
}

const body: Field = { type: "blocks", allow: ["hero", "richText", "callToAction", "latestNews", "picture"] }
const context: FieldContext = { entry: {}, published: false, setFollowing: vi.fn(), following: new Set() }
const Blocks = fieldInput("blocks")
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const hero: BlockItem = { id: "h1", type: "hero", heading: "Faster internet, no contract" }
const rich: BlockItem = { id: "r1", type: "richText", text: "Why switch" }
const cta: BlockItem = { id: "c1", type: "callToAction", label: "Check coverage in your area" }
const news: BlockItem = { id: "n1", type: "latestNews", count: 3 }

/** The blocks input kept in state the way the entry editor keeps it, recording every value it reports. */
async function show(initial: unknown, { issues = [] as string[] } = {}) {
  const seen: BlockItem[][] = []
  function Host() {
    const [value, setValue] = useState(initial)
    return (
      <Blocks
        name="body"
        field={body}
        value={value}
        onChange={(next: BlockItem[]) => {
          seen.push(next)
          setValue(next)
        }}
        issues={issues}
        context={context}
      />
    )
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(schemaQuery.queryKey, schema)
  render(
    <QueryClientProvider client={client}>
      <Host />
    </QueryClientProvider>,
  )
  // The block editor is its own chunk; wait for it to replace the placeholder.
  await screen.findByRole("button", { name: "Add block" })
  return { seen, last: () => seen[seen.length - 1]! }
}

const types = (items: BlockItem[]) => items.map((item) => item.type)
const cards = () => {
  const list = screen.queryByRole("list", { name: "Body" })
  return list ? within(list).queryAllByRole("listitem") : []
}
const card = (name: string) => {
  const found = cards().find((item) => within(item).queryByRole("heading", { name }) !== null)
  if (!found) throw new Error(`No block card named ${name}`)
  return within(found)
}
const headings = () => cards().map((item) => within(item).getByRole("heading").textContent)
const openMenu = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(card(name).getByRole("button", { name: `More actions for ${name}` }))
  return within(screen.getByRole("menu", { name: `Actions for ${name}` }))
}

describe("the block cards", () => {
  it("shows each block with its icon, name and fields, and counts them", async () => {
    await show([hero, cta])
    expect(screen.getByRole("group", { name: "Body" })).toBeInTheDocument()
    expect(screen.getByText("2 blocks")).toBeInTheDocument()
    expect(headings()).toEqual(["Hero", "Call to action"])
    expect(card("Hero").getByRole("textbox", { name: "Heading" })).toHaveValue("Faster internet, no contract")
    expect(cards()[0]!.querySelector('[data-icon="flag-banner"]')).not.toBeNull()
    expect(card("Hero").getByRole("button", { name: "Move Hero" })).toBeInTheDocument()
    expect(card("Hero").getByRole("button", { name: "Duplicate Hero" })).toBeInTheDocument()
  })

  it("starts with no blocks for an empty value", async () => {
    await show(null)
    expect(cards()).toHaveLength(0)
    expect(screen.getByText("No blocks yet")).toBeInTheDocument()
  })

  it("shows the field's issues, tied to the group", async () => {
    await show([hero], { issues: ["Block 1 (Hero), Heading: needs a value before publishing."] })
    expect(screen.getByRole("group", { name: "Body" })).toHaveAccessibleDescription("Block 1 (Hero), Heading: needs a value before publishing.")
  })
})

describe("nested fields", () => {
  it("use the registry's inputs and send each change up as a new list, keeping the other items as they were", async () => {
    const user = userEvent.setup()
    const { seen, last } = await show([hero, cta, news])
    const label = card("Call to action").getByRole("textbox", { name: "Label" })
    await user.clear(label)
    await user.type(label, "Go")
    const next = last()
    expect(next).toHaveLength(3)
    expect(next[1]).toEqual({ id: "c1", type: "callToAction", label: "Go" })
    expect(next[0]).toBe(hero)
    expect(next[2]).toBe(news)
    // One change from the input is one change from the field.
    expect(seen).toHaveLength(3)

    const count = card("Latest news").getByRole("spinbutton", { name: "Count" })
    await user.clear(count)
    await user.type(count, "5")
    expect(last()[2]).toEqual({ id: "n1", type: "latestNews", count: 5 })
    expect(last()[1]).toBe(next[1])
  })
})

describe("adding blocks", () => {
  it("lists only the field's allowed types, finds them by name, and adds the pick at the end with focus on its first field", async () => {
    const user = userEvent.setup()
    const { last } = await show([hero])
    await user.click(screen.getByRole("button", { name: "Add block" }))
    const search = screen.getByRole("combobox", { name: "Find a block" })
    expect(search).toHaveFocus()
    const options = () => within(screen.getByRole("listbox", { name: "Blocks" })).getAllByRole("option").map((option) => option.querySelector("[data-label]")?.textContent)
    expect(options()).toEqual(["Hero", "Rich text", "Call to action", "Latest news", "Picture"])

    await user.type(search, "act")
    expect(options()).toEqual(["Call to action"])
    await user.keyboard("{Enter}")

    expect(screen.queryByRole("combobox", { name: "Find a block" })).toBeNull()
    expect(types(last())).toEqual(["hero", "callToAction"])
    expect(last()[1]!.id).toMatch(UUID)
    expect(last()[0]).toBe(hero)
    await waitFor(() => expect(card("Call to action").getByRole("textbox", { name: "Label" })).toHaveFocus())
    expect(card("Call to action").getByRole("button", { name: "Call to action fields" })).toHaveAttribute("aria-expanded", "true")
  })

  it("says when nothing matches, and Esc closes the menu and returns focus", async () => {
    const user = userEvent.setup()
    const { seen } = await show([])
    const add = screen.getByRole("button", { name: "Add block" })
    await user.click(add)
    await user.type(screen.getByRole("combobox", { name: "Find a block" }), "zzz")
    expect(screen.getByText("No blocks match")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(add).toHaveFocus()
    expect(seen).toHaveLength(0)
  })

  it("stays open for a click inside it that is not a pick, and closes when focus leaves it", async () => {
    const user = userEvent.setup()
    await show([hero])
    await user.click(screen.getByRole("button", { name: "Add block" }))
    await user.click(screen.getByRole("listbox", { name: "Blocks" }))
    expect(screen.getByRole("combobox", { name: "Find a block" })).toHaveFocus()
    await user.click(card("Hero").getByRole("textbox", { name: "Heading" }))
    expect(screen.queryByRole("combobox", { name: "Find a block" })).toBeNull()
    expect(card("Hero").getByRole("textbox", { name: "Heading" })).toHaveFocus()
  })

  it("picks with the arrow keys and by clicking", async () => {
    const user = userEvent.setup()
    const { last } = await show([])
    await user.click(screen.getByRole("button", { name: "Add block" }))
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}")
    expect(types(last())).toEqual(["callToAction"])
    await user.click(screen.getByRole("button", { name: "Add block" }))
    await user.click(screen.getByRole("option", { name: /Latest news/ }))
    expect(types(last())).toEqual(["callToAction", "latestNews"])
  })

  it("adds below a block from that block's menu", async () => {
    const user = userEvent.setup()
    const { last } = await show([hero, news])
    const menu = await openMenu(user, "Hero")
    await user.click(menu.getByRole("menuitem", { name: "Add block below" }))
    await user.type(screen.getByRole("combobox", { name: "Find a block" }), "rich")
    await user.keyboard("{Enter}")
    expect(types(last())).toEqual(["hero", "richText", "latestNews"])
    expect(headings()).toEqual(["Hero", "Rich text", "Latest news"])
    await waitFor(() => expect(card("Rich text").getByRole("textbox", { name: "Text" })).toHaveFocus())
  })

  it("focuses the new block's heading when its first field has nothing to focus", async () => {
    const user = userEvent.setup()
    await show([])
    await user.click(screen.getByRole("button", { name: "Add block" }))
    await user.type(screen.getByRole("combobox", { name: "Find a block" }), "pic")
    await user.keyboard("{Enter}")
    // Picture's first field is a media field, which shows the file but has no control yet.
    await waitFor(() => expect(card("Picture").getByRole("heading", { name: "Picture" })).toHaveFocus())
  })
})

describe("folding", () => {
  it("hides the fields and shows the first text as a summary", async () => {
    const user = userEvent.setup()
    const { seen } = await show([hero, news])
    const toggle = card("Hero").getByRole("button", { name: "Hero fields" })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(card("Hero").queryByTestId("block-summary")).toBeNull()
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(card("Hero").queryByRole("textbox", { name: "Heading" })).toBeNull()
    expect(card("Hero").getByTestId("block-summary")).toHaveTextContent("Faster internet, no contract")

    await user.click(card("Latest news").getByRole("button", { name: "Latest news fields" }))
    expect(card("Latest news").queryByTestId("block-summary")).toBeNull()

    await user.click(toggle)
    expect(card("Hero").getByRole("textbox", { name: "Heading" })).toBeInTheDocument()
    // Folding is how the form looks, not a change to the entry.
    expect(seen).toHaveLength(0)
  })
})

describe("duplicating", () => {
  it("puts an open copy with a new id right after the original", async () => {
    const user = userEvent.setup()
    const { last } = await show([hero, news])
    await user.click(card("Hero").getByRole("button", { name: "Hero fields" }))
    await user.click(card("Hero").getByRole("button", { name: "Duplicate Hero" }))
    const next = last()
    expect(types(next)).toEqual(["hero", "hero", "latestNews"])
    expect(next[1]).toEqual({ ...hero, id: expect.stringMatching(UUID) })
    expect(next[1]!.id).not.toBe("h1")
    const copy = within(cards()[1]!)
    expect(copy.getByRole("button", { name: "Hero fields" })).toHaveAttribute("aria-expanded", "true")
    expect(copy.getByRole("textbox", { name: "Heading" })).toHaveValue("Faster internet, no contract")
  })
})

describe("moving with the menu", () => {
  it("moves up and down, and each is disabled at its end", async () => {
    const user = userEvent.setup()
    const { last, seen } = await show([hero, rich, cta])
    let menu = await openMenu(user, "Hero")
    expect(menu.getByRole("menuitem", { name: "Move up" })).toHaveAttribute("aria-disabled", "true")
    expect(menu.getByRole("menuitem", { name: "Move down" })).not.toHaveAttribute("aria-disabled")
    await user.click(menu.getByRole("menuitem", { name: "Move up" }))
    expect(seen).toHaveLength(0)
    await user.keyboard("{Escape}")

    menu = await openMenu(user, "Call to action")
    expect(menu.getByRole("menuitem", { name: "Move down" })).toHaveAttribute("aria-disabled", "true")
    await user.click(menu.getByRole("menuitem", { name: "Move up" }))
    expect(types(last())).toEqual(["hero", "callToAction", "richText"])
    expect(last()[1]).toBe(cta)
    expect(headings()).toEqual(["Hero", "Call to action", "Rich text"])
    expect(screen.getByText("Moved Call to action to position 2 of 3")).toBeInTheDocument()
    await waitFor(() => expect(card("Call to action").getByRole("button", { name: "More actions for Call to action" })).toHaveFocus())

    menu = await openMenu(user, "Hero")
    await user.click(menu.getByRole("menuitem", { name: "Move down" }))
    expect(types(last())).toEqual(["callToAction", "hero", "richText"])
  })

  it("opens with focus on the first item, moves between items with the arrow keys, and Esc returns focus", async () => {
    const user = userEvent.setup()
    await show([hero, rich])
    const more = card("Hero").getByRole("button", { name: "More actions for Hero" })
    await user.click(more)
    const menu = within(screen.getByRole("menu", { name: "Actions for Hero" }))
    expect(menu.getByRole("menuitem", { name: "Add block below" })).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(menu.getByRole("menuitem", { name: "Move up" })).toHaveFocus()
    await user.keyboard("{ArrowUp}{ArrowUp}")
    expect(menu.getByRole("menuitem", { name: "Remove" })).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("menu")).toBeNull()
    expect(more).toHaveFocus()
  })
})

describe("removing", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
  afterEach(() => vi.useRealTimers())

  it("takes effect at once and offers Undo for 8 seconds", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { last } = await show([hero, rich, cta])
    const menu = await openMenu(user, "Hero")
    await user.click(menu.getByRole("menuitem", { name: "Remove" }))
    expect(types(last())).toEqual(["richText", "callToAction"])
    expect(headings()).toEqual(["Rich text", "Call to action"])
    const toast = screen.getByTestId("undo-toast")
    expect(toast).toHaveAttribute("role", "status")
    expect(toast).toHaveAttribute("aria-live", "polite")
    expect(toast).toHaveTextContent("Removed Hero")
    expect(within(toast).getByRole("button", { name: "Undo" })).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(7_900))
    expect(screen.getByText("Removed Hero")).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(screen.queryByText("Removed Hero")).toBeNull()
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
    expect(types(last())).toEqual(["richText", "callToAction"])
  })

  it("Undo puts the block back at its place with the same id", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { last } = await show([hero, rich, cta])
    const menu = await openMenu(user, "Rich text")
    await user.click(menu.getByRole("menuitem", { name: "Remove" }))
    expect(types(last())).toEqual(["hero", "callToAction"])
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(last()).toEqual([hero, rich, cta])
    expect(last()[1]).toBe(rich)
    expect(screen.queryByText("Removed Rich text")).toBeNull()
    expect(headings()).toEqual(["Hero", "Rich text", "Call to action"])
  })

  it("only the latest removal can be undone", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { last } = await show([hero, rich, cta])
    await user.click((await openMenu(user, "Hero")).getByRole("menuitem", { name: "Remove" }))
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    await user.click((await openMenu(user, "Call to action")).getByRole("menuitem", { name: "Remove" }))
    expect(screen.getByText("Removed Call to action")).toBeInTheDocument()
    expect(screen.queryByText("Removed Hero")).toBeNull()
    // The new removal has its own 8 seconds.
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(last()).toEqual([rich, cta])
  })

  it("moves focus to the block that took the removed one's place", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await show([hero, rich])
    await user.click((await openMenu(user, "Hero")).getByRole("menuitem", { name: "Remove" }))
    await waitFor(() => expect(card("Rich text").getByRole("heading", { name: "Rich text" })).toHaveFocus())
    await user.click((await openMenu(user, "Rich text")).getByRole("menuitem", { name: "Remove" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "Add block" })).toHaveFocus())
  })
})

describe("a block type the schema no longer has", () => {
  it("says so, shows its values as read-only JSON, and offers only Remove", async () => {
    const user = userEvent.setup()
    const stale: BlockItem = { id: "s1", type: "banner", text: "Old" }
    const { last } = await show([hero, stale])
    const item = card("Banner")
    expect(item.getByText("This block type no longer exists")).toBeInTheDocument()
    const json = item.getByTestId("block-json")
    expect(JSON.parse(json.textContent ?? "")).toEqual(stale)
    expect(json.closest("[contenteditable], textarea, input")).toBeNull()
    expect(item.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual(["Remove Banner"])
    expect(item.queryByRole("textbox")).toBeNull()
    await user.click(item.getByRole("button", { name: "Remove Banner" }))
    expect(last()).toEqual([hero])
  })

  it("treats a type the field does not allow the same way", async () => {
    await show([{ id: "q1", type: "quote", text: "Hi" }])
    expect(card("Quote").getByText("This block type no longer exists")).toBeInTheDocument()
  })
})

describe("keyboard reordering", () => {
  // jsdom does no layout, and dnd-kit finds where a block can go from where the cards are. Each card is given a
  // place in a column: 60 pixels apart, in the order they are on the page.
  let restore: () => void
  beforeEach(() => {
    const original = Element.prototype.getBoundingClientRect
    const scroll = Element.prototype.scrollIntoView
    Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
      const all = [...document.querySelectorAll("[data-block-card]")]
      const at = all.indexOf(this)
      if (at === -1) return original.call(this)
      const top = at * 60
      return { x: 0, y: top, top, left: 0, right: 400, bottom: top + 50, width: 400, height: 50, toJSON: () => ({}) } as DOMRect
    }
    Element.prototype.scrollIntoView = () => {}
    restore = () => {
      Element.prototype.getBoundingClientRect = original
      Element.prototype.scrollIntoView = scroll
    }
  })
  afterEach(() => restore())

  const live = () => screen.getAllByRole("status").map((region) => region.textContent).join(" | ")

  it("picks up with Space, moves with the arrows, drops with Space, and says where the block went", async () => {
    const user = userEvent.setup()
    const { last } = await show([rich, hero, cta, news])
    const handle = card("Rich text").getByRole("button", { name: "Move Rich text" })
    handle.focus()
    await user.keyboard(" ")
    await waitFor(() => expect(live()).toContain("Picked up Rich text at position 1 of 4"))
    await user.keyboard("{ArrowDown}")
    await waitFor(() => expect(live()).toContain("Rich text is at position 2 of 4"))
    expect(screen.getByTestId("move-hint")).toHaveTextContent("Moving Rich text: position 2 of 4.")
    await user.keyboard(" ")
    await waitFor(() => expect(types(last())).toEqual(["hero", "richText", "callToAction", "latestNews"]))
    expect(last()[1]).toBe(rich)
    await waitFor(() => expect(live()).toContain("Moved Rich text to position 2 of 4"))
    expect(headings()).toEqual(["Hero", "Rich text", "Call to action", "Latest news"])
    expect(screen.queryByTestId("move-hint")).toBeNull()
  })

  it("Esc during a move puts the block back", async () => {
    const user = userEvent.setup()
    const { seen } = await show([rich, hero, cta, news])
    const handle = card("Rich text").getByRole("button", { name: "Move Rich text" })
    handle.focus()
    await user.keyboard(" ")
    await waitFor(() => expect(live()).toContain("Picked up Rich text"))
    await user.keyboard("{ArrowDown}")
    await waitFor(() => expect(live()).toContain("Rich text is at position 2 of 4"))
    await user.keyboard("{ArrowDown}")
    await waitFor(() => expect(live()).toContain("Rich text is at position 3 of 4"))
    await user.keyboard("{Escape}")
    await waitFor(() => expect(live()).toContain("Cancelled. Rich text stays at position 1 of 4"))
    expect(seen).toHaveLength(0)
    expect(headings()).toEqual(["Rich text", "Hero", "Call to action", "Latest news"])
  })

  it("tells screen reader users how to move a block", async () => {
    await show([rich, hero])
    const handle = card("Rich text").getByRole("button", { name: "Move Rich text" })
    expect(handle).toHaveAccessibleDescription(/press Space/)
  })
})
