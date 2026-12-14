import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const schema = {
  collections: {
    news: {
      id: "c_news",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        summary: { id: "f_summary", type: "text" },
        slug: { id: "f_slug", type: "slug", from: "title" },
        body: { id: "f_body", type: "richtext" },
        views: { id: "f_views", type: "number", unique: true },
        featured: { id: "f_featured", type: "boolean" },
        publishedAt: { id: "f_published", type: "date" },
        category: { id: "f_category", type: "select", options: ["Company", "Network", "Product", "People"], required: true },
        cover: { id: "f_cover", type: "media" },
        author: { id: "f_author", type: "relation", to: "authors" },
        data: { id: "f_data", type: "json" },
        sections: { id: "f_sections", type: "blocks", allow: ["hero"] },
      },
    },
    authors: { id: "c_authors", fields: { name: { id: "f_name", type: "text" } } },
  },
  blocks: {
    hero: { id: "b_hero", fields: { heading: { id: "f_heading", type: "text" } } },
    quote: { id: "b_quote", label: "Pull quote", fields: { text: { id: "f_text", type: "text" } } },
  },
}

const RENAME_NOTE = "Renaming keeps existing values. Code that uses the old name needs updating."
const dev = { schema, revision: "r_abcd", mode: "dev", file: "/srv/site/powcket.schema.ts", lock: null }

function serve() {
  return mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": { data: schema },
    "GET /api/schema/state": { data: dev },
  })
}

async function open(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  await screen.findByRole("navigation", { name: "Types" })
  return { router }
}

const fields = () => within(screen.getByRole("list", { name: "Fields" }))
const row = (label: string) => fields().getByRole("link", { name: new RegExp(`^${label},`) })
const rowLabels = () => fields().getAllByRole("link").map((link) => link.textContent!.split(",")[0])
const settings = () => within(screen.getByRole("complementary", { name: "Field settings" }))
const optionValues = () => within(settings().getByRole("group", { name: "Options" })).getAllByRole("textbox").map((input) => (input as HTMLInputElement).value)

/** The settings only some types have, and how each is found. */
const TYPE_OPTIONS = {
  Unique: "switch",
  From: "combobox",
  Options: "group",
  To: "combobox",
  "One or many": "group",
  "Allowed blocks": "group",
} as const

it("each type shows exactly its options", async () => {
  serve()
  const { router } = await open("/admin/content-types?type=collections.news")
  const cases: [field: string, type: string, options: (keyof typeof TYPE_OPTIONS)[]][] = [
    ["title", "Text", ["Unique"]],
    ["body", "Rich text", []],
    ["views", "Number", ["Unique"]],
    ["featured", "Boolean", []],
    ["publishedAt", "Date", []],
    ["category", "Select", ["Options"]],
    ["cover", "Media", []],
    ["author", "Relation", ["To", "One or many"]],
    ["data", "JSON", []],
    ["slug", "Slug", ["From"]],
    ["sections", "Blocks", ["Allowed blocks"]],
  ]
  for (const [field, type, options] of cases) {
    await router.navigate({ to: "/content-types", search: { type: "collections.news", field } })
    await waitFor(() => expect(settings().getByRole("textbox", { name: "Name in code" })).toHaveValue(field))
    const aside = settings()
    expect(aside.getByRole("textbox", { name: "Label" })).toBeInTheDocument()
    expect(aside.getByRole("combobox", { name: "Type" })).toHaveDisplayValue(type)
    expect(aside.getByRole("switch", { name: "Required" })).toBeInTheDocument()
    expect(aside.getByRole("button", { name: "Delete field" })).toBeInTheDocument()
    const shown = (Object.keys(TYPE_OPTIONS) as (keyof typeof TYPE_OPTIONS)[]).filter((name) => aside.queryByRole(TYPE_OPTIONS[name], { name }))
    expect(shown, field).toEqual(options)
  }

  // Each shows the values it has
  await router.navigate({ to: "/content-types", search: { type: "collections.news", field: "views" } })
  await waitFor(() => expect(settings().getByRole("switch", { name: "Unique" })).toHaveAttribute("aria-checked", "true"))
  expect(settings().getByRole("switch", { name: "Required" })).toHaveAttribute("aria-checked", "false")
  await router.navigate({ to: "/content-types", search: { type: "collections.news", field: "author" } })
  await waitFor(() => expect(settings().getByRole("combobox", { name: "To" })).toHaveDisplayValue("Authors"))
  expect(settings().getByRole("radio", { name: "One" })).toBeChecked()
  await router.navigate({ to: "/content-types", search: { type: "collections.news", field: "sections" } })
  await waitFor(() => expect(settings().getByRole("checkbox", { name: "Hero" })).toBeChecked())
  expect(settings().getByRole("checkbox", { name: "Pull quote" })).not.toBeChecked()
})

it("the settings change the field", async () => {
  const user = userEvent.setup()
  serve()
  await open("/admin/content-types?type=collections.news&field=author")
  await user.click(settings().getByRole("radio", { name: "Many" }))
  expect(row("Author")).toHaveTextContent("Many Authors")
  await user.selectOptions(settings().getByRole("combobox", { name: "To" }), "News")
  expect(row("Author")).toHaveTextContent("Many News")
  await user.click(settings().getByRole("switch", { name: "Required" }))
  expect(row("Author")).toHaveTextContent("Required")

  await user.click(row("Sections"))
  await user.click(settings().getByRole("checkbox", { name: "Pull quote" }))
  expect(row("Sections")).toHaveTextContent("Blocks, 2 allowed")
  await user.click(settings().getByRole("checkbox", { name: "Hero" }))
  await user.click(settings().getByRole("checkbox", { name: "Pull quote" }))
  // At least one block is needed
  expect(settings().getByRole("group", { name: "Allowed blocks" })).toHaveAccessibleDescription("Allow at least one block.")
})

it("slug From lists only text fields of the type", async () => {
  const user = userEvent.setup()
  serve()
  await open("/admin/content-types?type=collections.news&field=slug")
  const from = settings().getByRole("combobox", { name: "From" })
  expect(within(from).getAllByRole("option").map((option) => option.textContent)).toEqual(["None", "Title", "Summary"])
  expect(from).toHaveDisplayValue("Title")

  await user.selectOptions(from, "Summary")
  expect(row("Slug")).toHaveTextContent("Slug from Summary")
  await user.selectOptions(from, "None")
  expect(row("Slug")).toHaveTextContent(/^Slug, slug, Slug/)
})

it("blocks is not offered inside a block type", async () => {
  const user = userEvent.setup()
  serve()
  await open("/admin/content-types?type=blocks.hero&field=heading")
  const typeMenu = settings().getByRole("combobox", { name: "Type" })
  expect(within(typeMenu).getAllByRole("option")).toHaveLength(10)
  expect(within(typeMenu).queryByRole("option", { name: "Blocks" })).toBeNull()

  await user.click(screen.getByRole("button", { name: "Add field" }))
  const menu = within(screen.getByRole("menu", { name: "Field types" }))
  expect(menu.getAllByRole("menuitem")).toHaveLength(10)
  expect(menu.queryByRole("menuitem", { name: "Blocks" })).toBeNull()
  await user.keyboard("{Escape}")

  // A collection has it
  await user.click(within(await screen.findByRole("navigation", { name: "Types" })).getByRole("link", { name: /^News/ }))
  await user.click(screen.getByRole("button", { name: "Add field" }))
  expect(within(screen.getByRole("menu", { name: "Field types" })).getByRole("menuitem", { name: "Blocks" })).toHaveAccessibleDescription(
    "A page built from blocks",
  )
})

it("Add field lists each type with a description, asks for the label inline, and selects the new field", async () => {
  const user = userEvent.setup()
  serve()
  const { router } = await open("/admin/content-types?type=collections.authors")
  const add = screen.getByRole("button", { name: "Add field" })
  await user.click(add)
  const menu = within(screen.getByRole("menu", { name: "Field types" }))
  // Each is named by its type, and described in a line
  const expected = [
    ["Text", "Short text, like a title"],
    ["Rich text", "Formatted text with links and lists"],
    ["Number", "A number"],
    ["Boolean", "Yes or no"],
    ["Date", "A date, with an optional time"],
    ["Select", "One of a list of options"],
    ["Media", "An image or file"],
    ["Relation", "Links to entries in a collection"],
    ["JSON", "Structured data for developers"],
    ["Slug", "Part of a web address, made from a title"],
    ["Blocks", "A page built from blocks"],
  ] as const
  expect(menu.getAllByRole("menuitem")).toEqual(expected.map(([name]) => menu.getByRole("menuitem", { name })))
  for (const [name, description] of expected) expect(menu.getByRole("menuitem", { name })).toHaveAccessibleDescription(description)
  // Focus starts on the first type, and the arrow keys move it
  expect(menu.getByRole("menuitem", { name: "Text" })).toHaveFocus()
  await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}")
  expect(menu.getByRole("menuitem", { name: "Date" })).toHaveFocus()
  await user.keyboard("{Enter}")

  const naming = within(screen.getByRole("group", { name: "New date field" }))
  const label = naming.getByRole("textbox", { name: "Label" })
  expect(label).toHaveFocus()
  // A label without letters can't make a name
  await user.type(label, "123{Enter}")
  expect(label).toHaveAccessibleDescription("Use at least one letter, so the label can make a name in code.")
  await user.clear(label)
  await user.type(label, "Published at{Enter}")

  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.authors", field: "publishedAt" }))
  expect(row("Published at")).toHaveTextContent("Published at, publishedAt, Date, Unsaved")
  expect(settings().getByRole("heading", { name: "Published at" })).toHaveFocus()
  expect(settings().getByRole("combobox", { name: "Type" })).toHaveDisplayValue("Date")
  expect(settings().queryByText(RENAME_NOTE)).toBeNull()

  // The new field's name follows its label until the name is edited
  const fieldLabel = settings().getByRole("textbox", { name: "Label" })
  await user.clear(fieldLabel)
  await user.type(fieldLabel, "Born on")
  expect(settings().getByRole("textbox", { name: "Name in code" })).toHaveValue("bornOn")
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.authors", field: "bornOn" }))
  const name = settings().getByRole("textbox", { name: "Name in code" })
  await user.clear(name)
  await user.type(name, "birthday")
  await user.clear(settings().getByRole("textbox", { name: "Label" }))
  await user.type(settings().getByRole("textbox", { name: "Label" }), "Birthday")
  expect(settings().getByRole("textbox", { name: "Name in code" })).toHaveValue("birthday")

  // Esc puts the label away and focus back on Add field
  await user.click(add)
  await user.keyboard("{Enter}")
  await user.keyboard("{Escape}")
  expect(screen.queryByRole("group", { name: "New text field" })).toBeNull()
  expect(add).toHaveFocus()
})

it("renaming a field moves the address to the new name and shows the rename note for saved fields only", async () => {
  const user = userEvent.setup()
  serve()
  const { router } = await open("/admin/content-types?type=collections.news&field=summary")
  expect(settings().getByText(RENAME_NOTE)).toBeInTheDocument()
  const name = settings().getByRole("textbox", { name: "Name in code" })

  // A name that starts with a digit, or is taken, isn't used
  await user.clear(name)
  await user.type(name, "1")
  expect(name).toHaveAccessibleDescription(`${RENAME_NOTE} Name in code must start with a lowercase letter and use up to 30 letters and digits`)
  await user.clear(name)
  await user.paste("title")
  expect(name).toHaveAccessibleDescription(`${RENAME_NOTE} Another field is already called title`)
  expect(router.state.location.search).toEqual({ type: "collections.news", field: "summary" })

  await user.clear(name)
  await user.paste("excerpt")
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.news", field: "excerpt" }))
  expect(row("Excerpt")).toHaveAttribute("aria-current", "page")
  expect(settings().getByRole("textbox", { name: "Name in code" })).toHaveFocus()
  expect(settings().getByText(RENAME_NOTE)).toBeInTheDocument()

  // Renaming a slug's source keeps the slug on it
  await router.navigate({ to: "/content-types", search: { type: "collections.news", field: "title" } })
  await waitFor(() => expect(settings().getByRole("textbox", { name: "Name in code" })).toHaveValue("title"))
  await user.clear(settings().getByRole("textbox", { name: "Name in code" }))
  await user.paste("headline")
  expect(row("Slug")).toHaveTextContent("Slug from Headline")

  // A new field has no saved name to keep
  await user.click(screen.getByRole("button", { name: "Add field" }))
  await user.click(within(screen.getByRole("menu", { name: "Field types" })).getByRole("menuitem", { name: "Text" }))
  await user.type(within(screen.getByRole("group", { name: "New text field" })).getByRole("textbox", { name: "Label" }), "Kicker{Enter}")
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.news", field: "kicker" }))
  expect(settings().queryByText(RENAME_NOTE)).toBeNull()
})

it("select options can be added, renamed, removed and reordered with the keyboard", async () => {
  const user = userEvent.setup()
  serve()
  await open("/admin/content-types?type=collections.news&field=category")
  expect(optionValues()).toEqual(["Company", "Network", "Product", "People"])

  await user.click(settings().getByRole("button", { name: "Add option" }))
  expect(optionValues()).toEqual(["Company", "Network", "Product", "People", "Option 5"])
  const added = settings().getByRole("textbox", { name: "Option 5" })
  expect(added).toHaveFocus()
  expect(row("Category")).toHaveTextContent("Select, 5 options")

  await user.clear(added)
  await user.type(added, "Events")
  expect(optionValues()).toEqual(["Company", "Network", "Product", "People", "Events"])

  await user.click(settings().getByRole("button", { name: "Remove Network" }))
  expect(optionValues()).toEqual(["Company", "Product", "People", "Events"])
  // Focus goes to the option that took its place
  expect(settings().getByRole("textbox", { name: "Option 2" })).toHaveFocus()

  const down = settings().getByRole("button", { name: "Move Company down" })
  down.focus()
  await user.keyboard("{Enter}")
  expect(optionValues()).toEqual(["Product", "Company", "People", "Events"])
  expect(settings().getByRole("button", { name: "Move Company down" })).toHaveFocus()
  expect(screen.getByText("Moved Company to position 2 of 4")).toBeInTheDocument()
  await user.keyboard("{Enter}{Enter}")
  expect(optionValues()).toEqual(["Product", "People", "Events", "Company"])
  // At the end it stays, and says why
  expect(settings().getByRole("button", { name: "Move Company down" })).toHaveAttribute("aria-disabled", "true")
  await user.keyboard("{Enter}")
  expect(optionValues()).toEqual(["Product", "People", "Events", "Company"])
  await user.click(settings().getByRole("button", { name: "Move Events up" }))
  expect(optionValues()).toEqual(["Product", "Events", "People", "Company"])
  expect(settings().getByRole("button", { name: "Move Product up" })).toHaveAttribute("aria-disabled", "true")
})

it("issues show next to the input they belong to", async () => {
  const user = userEvent.setup()
  serve()
  const { router } = await open("/admin/content-types?type=collections.news&field=summary")
  const name = settings().getByRole("textbox", { name: "Name in code" })
  await user.clear(name)
  await user.type(name, "titlE")
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.news", field: "titlE" }))
  expect(name).toHaveAttribute("aria-invalid", "true")
  expect(name).toHaveAccessibleDescription(`${RENAME_NOTE} Name in code differs from another name only by upper and lower case, or repeats it`)
  expect(settings().getByRole("textbox", { name: "Label" })).not.toHaveAttribute("aria-invalid")

  // The other field it clashes with is fine
  await user.click(row("Title"))
  expect(settings().getByRole("textbox", { name: "Name in code" })).not.toHaveAttribute("aria-invalid")
  expect(settings().queryByText(/differs from another name/)).toBeNull()

  // A repeated option shows by the options. An empty one shows by that option.
  await user.click(row("Category"))
  const second = settings().getByRole("textbox", { name: "Option 2" })
  await user.clear(second)
  expect(second).toHaveAccessibleDescription("This option is empty.")
  await user.type(second, "Company")
  expect(second).not.toHaveAttribute("aria-invalid")
  expect(settings().getByRole("group", { name: "Options" })).toHaveAccessibleDescription("Options has the same option twice")
  expect(settings().getByRole("textbox", { name: "Name in code" })).not.toHaveAttribute("aria-invalid")
})

it("deleting a field removes it at once, and slugs that used it no longer do", async () => {
  const user = userEvent.setup()
  serve()
  const { router } = await open("/admin/content-types?type=collections.news&field=title")
  await user.click(settings().getByRole("button", { name: "Delete field" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(fields().queryByRole("link", { name: /^Title,/ })).toBeNull()
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.news" }))
  expect(settings().getByText("Select a field to see its settings.")).toBeInTheDocument()
  // Focus goes to the field that took its place
  expect(row("Summary")).toHaveFocus()
  expect(row("Slug")).toHaveTextContent(/^Slug, slug, Slug/)
})

it("changing type resets type options", async () => {
  const user = userEvent.setup()
  serve()
  await open("/admin/content-types?type=collections.news&field=category")
  const typeMenu = () => settings().getByRole("combobox", { name: "Type" })

  await user.selectOptions(typeMenu(), "Relation")
  expect(settings().getByRole("combobox", { name: "To" })).toHaveDisplayValue("News")
  expect(settings().getByRole("radio", { name: "One" })).toBeChecked()
  // Required isn't a type option, so it stays
  expect(settings().getByRole("switch", { name: "Required" })).toHaveAttribute("aria-checked", "true")
  expect(row("Category")).toHaveTextContent("One News")

  await user.selectOptions(typeMenu(), "Select")
  expect(optionValues()).toEqual(["Option 1"])
  await user.selectOptions(typeMenu(), "Blocks")
  expect(settings().getByRole("checkbox", { name: "Hero" })).toBeChecked()
  expect(settings().getByRole("checkbox", { name: "Pull quote" })).toBeChecked()

  await user.click(row("Views"))
  await user.selectOptions(typeMenu(), "Text")
  expect(settings().getByRole("switch", { name: "Unique" })).toHaveAttribute("aria-checked", "false")

  // A slug's source that is no longer text stops being its source
  await user.click(row("Title"))
  await user.selectOptions(typeMenu(), "Rich text")
  expect(row("Slug")).toHaveTextContent(/^Slug, slug, Slug/)
})

describe("reordering fields", () => {
  // jsdom does no layout, and dnd-kit finds where a row can go from where the rows are. Each row is given a place
  // in a column: 40 pixels apart, in the order they are on the page.
  let restore: () => void
  beforeEach(() => {
    const original = Element.prototype.getBoundingClientRect
    const scroll = Element.prototype.scrollIntoView
    Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
      const all = [...document.querySelectorAll("[data-field-row]")]
      const at = all.indexOf(this)
      if (at === -1) return original.call(this)
      const top = at * 40
      return { x: 0, y: top, top, left: 0, right: 400, bottom: top + 36, width: 400, height: 36, toJSON: () => ({}) } as DOMRect
    }
    Element.prototype.scrollIntoView = () => {}
    restore = () => {
      Element.prototype.getBoundingClientRect = original
      Element.prototype.scrollIntoView = scroll
    }
  })
  afterEach(() => restore())

  const live = () => screen.getAllByRole("status").map((region) => region.textContent).join(" | ")

  it("a field moves with the keyboard and is announced", async () => {
    const user = userEvent.setup()
    serve()
    await open("/admin/content-types?type=collections.news")
    const handle = fields().getByRole("button", { name: "Move Title" })
    expect(handle).toHaveAccessibleDescription(/press Space/)
    handle.focus()
    await user.keyboard(" ")
    await waitFor(() => expect(live()).toContain("Picked up Title at position 1 of 12"))
    await user.keyboard("{ArrowDown}")
    await waitFor(() => expect(live()).toContain("Title is at position 2 of 12"))
    expect(screen.getByTestId("move-hint")).toHaveTextContent("Moving Title: position 2 of 12.")
    await user.keyboard(" ")
    await waitFor(() => expect(rowLabels().slice(0, 3)).toEqual(["Summary", "Title", "Slug"]))
    await waitFor(() => expect(live()).toContain("Moved Title to position 2 of 12"))
    expect(fields().getByRole("button", { name: "Move Title" })).toHaveFocus()
    expect(screen.queryByTestId("move-hint")).toBeNull()

    // Esc puts it back
    fields().getByRole("button", { name: "Move Slug" }).focus()
    await user.keyboard(" ")
    await waitFor(() => expect(live()).toContain("Picked up Slug at position 3 of 12"))
    await user.keyboard("{ArrowUp}")
    await waitFor(() => expect(live()).toContain("Slug is at position 2 of 12"))
    await user.keyboard("{Escape}")
    await waitFor(() => expect(live()).toContain("Cancelled. Slug stays at position 3 of 12"))
    expect(rowLabels().slice(0, 3)).toEqual(["Summary", "Title", "Slug"])
  })
})
