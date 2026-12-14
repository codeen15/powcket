import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { summaryOf } from "../src/builder/FieldList.tsx"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler, type Reply } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const editor = { ...owner, id: "u2", name: "Eli", email: "eli@example.com", role: "editor" }

const schema = {
  collections: {
    news: {
      id: "c_news",
      icon: "newspaper",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        slug: { id: "f_slug", type: "slug", from: "title" },
        category: { id: "f_category", type: "select", options: ["Company", "Network", "Product", "People"], required: true },
        author: { id: "f_author", type: "relation", to: "authors" },
        reviewers: { id: "f_reviewers", type: "relation", to: "authors", many: true },
        sections: { id: "f_sections", type: "blocks", allow: ["hero", "richText", "callToAction"] },
      },
    },
    authors: { id: "c_authors", icon: "users", fields: { name: { id: "f_name", type: "text" } } },
  },
  singletons: { siteSettings: { id: "s_site", fields: { siteName: { id: "f_sitename", type: "text" } } } },
  blocks: {
    hero: { id: "b_hero", fields: { heading: { id: "f_heading", type: "text" } } },
    richText: { id: "b_richtext", fields: { body: { id: "f_body", type: "richtext" } } },
    callToAction: { id: "b_cta", fields: { link: { id: "f_link", type: "text" } } },
  },
}

const LOCKED = "Locked in production. Content types match the deployed schema file. Unlock to edit them here, then run powcket pull to bring the changes into your code."
const UNLOCKED = "Unlocked by Ada. Changes apply to the live site when you save. Run powcket pull to bring them into your code."
const UNLOCK_CONFIRM = "Edits made here apply to the live site at once. Developers need to run powcket pull before their next deploy."
const RENAME_NOTE = "Renaming keeps existing values. Code that uses the old name needs updating."

const dev = { schema, revision: "r_abcd", mode: "dev", file: "/srv/site/powcket.schema.ts", lock: null }
const locked = { schema, revision: "r_abcd", mode: "production", file: null, lock: { locked: true, changedBy: null, changedAt: null } }

function serve(state: unknown = dev, { user = owner, handlers = {} }: { user?: typeof owner; handlers?: Record<string, Handler> } = {}) {
  return mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user } },
    "GET /api/schema": { data: schema },
    "GET /api/schema/state": { data: state },
    ...handlers,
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
  return { router, queryClient }
}

const types = async () => within(await screen.findByRole("navigation", { name: "Types" }))
const fields = () => within(screen.getByRole("list", { name: "Fields" }))
const row = (label: string) => fields().getByRole("link", { name: new RegExp(`^${label},`) })
const textOf = (text: string) => (_: string, element: Element | null) => element?.textContent === text && element.tagName === "P"

it("editors are sent away from the builder", async () => {
  const mock = serve(dev, { user: editor, handlers: { "POST /api/content/news/query": { data: [] }, "POST /api/content/news/query/count": { data: 0 } } })
  const { router } = await open("/admin/content-types")
  await waitFor(() => expect(router.state.location.pathname).toBe("/c/news"))
  expect(mock.mock.calls.some(([url]) => String(url).includes("/api/schema/state"))).toBe(false)
})

it("selects the first type and puts it in the address", async () => {
  serve()
  const { router } = await open("/admin/content-types")
  const list = await types()
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.news" }))
  expect(list.getByRole("link", { name: /^News/ })).toHaveAttribute("aria-current", "page")
  expect(list.getByRole("link", { name: /^Authors/ })).not.toHaveAttribute("aria-current")
  for (const group of ["Collections", "Singletons", "Blocks"]) expect(list.getByRole("heading", { name: group })).toBeInTheDocument()
  expect(list.getAllByRole("link").map((link) => link.textContent)).toEqual([
    "Menu groups, 0 groups",
    "News, 6 fields",
    "Authors, 1 field",
    "Site settings, 1 field",
    "Hero, 1 field",
    "Rich text, 1 field",
    "Call to action, 1 field",
  ])

  // An unknown type is replaced by the first, and so is a field the type doesn't have
  await router.navigate({ to: "/content-types", search: { type: "collections.nope", field: "title" } })
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.news" }))
  await router.navigate({ to: "/content-types", search: { type: "blocks.hero", field: "nope" } })
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "blocks.hero" }))
  expect(list.getByRole("link", { name: /^Hero/ })).toHaveAttribute("aria-current", "page")
})

it("shows field rows with type summaries and required tags", async () => {
  serve()
  const { router } = await open("/admin/content-types?type=collections.news")
  await types()
  expect(fields().getAllByRole("listitem")).toHaveLength(6)
  expect(row("Title")).toHaveTextContent("Title, title, Text, Required")
  expect(row("Slug")).toHaveTextContent("Slug from Title")
  expect(row("Category")).toHaveTextContent("Select, 4 options")
  expect(row("Category")).toHaveTextContent("Required")
  expect(row("Author")).toHaveTextContent("One Author")
  expect(row("Reviewers")).toHaveTextContent("Many Authors")
  expect(row("Sections")).toHaveTextContent("Blocks, 3 allowed")
  expect(fields().getAllByText("Required")).toHaveLength(2)
  expect(within(row("Slug")).queryByText("Required")).toBeNull()
  expect(screen.queryByText("Unsaved")).toBeNull()

  // Choosing a field puts it in the address
  await userEvent.setup().click(row("Category"))
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.news", field: "category" }))
  expect(row("Category")).toHaveAttribute("aria-current", "page")
  expect(within(screen.getByRole("complementary", { name: "Field settings" })).getByRole("heading", { name: "Category" })).toBeInTheDocument()
})

it("locked production shows the banner and disables editing", async () => {
  serve(locked)
  const { router } = await open("/admin/content-types")
  const list = await types()
  expect(screen.getByText(textOf(LOCKED))).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Unlock editing" })).toBeEnabled()
  expect(screen.getByRole("textbox", { name: "Label" })).toBeDisabled()
  expect(screen.getByRole("textbox", { name: "Name in code" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Delete collection" })).toBeDisabled()
  expect(list.getByRole("button", { name: "New collection" })).toBeDisabled()
  expect(list.getByRole("button", { name: "New block" })).toBeDisabled()
  expect(screen.queryByText(/Changes are saved to/)).toBeNull()

  // Looking around still works: a disabled fieldset disables its form controls, not its links. (user-event treats
  // everything in one as disabled, so this clicks directly.)
  fireEvent.click(list.getByRole("link", { name: /^Authors/ }))
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.authors" }))
})

it("unlocking asks first, then enables editing", async () => {
  const user = userEvent.setup()
  const unlocked = { locked: false, changedBy: { name: "Ada" }, changedAt: "2026-12-13T10:00:00.000Z" }
  // Each action refreshes the state afterwards, which then has the new lock
  let lock: unknown = locked.lock
  const mock = serve(locked, {
    handlers: {
      "GET /api/schema/state": () => ({ data: { ...locked, lock } }),
      "POST /api/schema/unlock": () => ({ data: (lock = unlocked) }),
      "POST /api/schema/lock": () => ({ data: (lock = { ...unlocked, locked: true }) }),
    },
  })
  await open("/admin/content-types")
  await types()
  const posts = () => mock.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => String(url))

  await user.click(screen.getByRole("button", { name: "Unlock editing" }))
  let dialog = within(screen.getByRole("dialog", { name: "Unlock editing?" }))
  expect(dialog.getByText(UNLOCK_CONFIRM)).toBeInTheDocument()
  await user.click(dialog.getByRole("button", { name: "Cancel" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(posts()).toEqual([])
  expect(screen.getByRole("textbox", { name: "Label" })).toBeDisabled()

  await user.click(screen.getByRole("button", { name: "Unlock editing" }))
  dialog = within(screen.getByRole("dialog", { name: "Unlock editing?" }))
  await user.click(dialog.getByRole("button", { name: "Unlock editing" }))
  expect(await screen.findByText(textOf(UNLOCKED))).toBeInTheDocument()
  expect(posts()).toEqual(["/api/schema/unlock"])
  expect(screen.getByRole("textbox", { name: "Label" })).toBeEnabled()
  expect(screen.queryByText(textOf(LOCKED))).toBeNull()

  await user.click(screen.getByRole("button", { name: "Lock" }))
  expect(await screen.findByText(textOf(LOCKED))).toBeInTheDocument()
  expect(posts()).toEqual(["/api/schema/unlock", "/api/schema/lock"])
  expect(screen.getByRole("textbox", { name: "Label" })).toBeDisabled()
})

it("dev shows the file name and no lock", async () => {
  serve(dev)
  await open("/admin/content-types")
  await types()
  expect(screen.getByText(textOf("Changes are saved to powcket.schema.ts"))).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Unlock editing" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Lock" })).toBeNull()
  expect(screen.queryByText(/Locked in production/)).toBeNull()
  expect(screen.getByRole("textbox", { name: "Label" })).toBeEnabled()
})

it("a new collection follows its label for the name until the name is edited", async () => {
  const user = userEvent.setup()
  serve()
  const { router } = await open("/admin/content-types")
  const list = await types()
  // A saved type says what renaming does
  expect(screen.getByText(RENAME_NOTE)).toBeInTheDocument()

  await user.click(list.getByRole("button", { name: "New collection" }))
  const dialog = within(screen.getByRole("dialog", { name: "New collection" }))
  // A label without letters can't make a name
  await user.type(dialog.getByRole("textbox", { name: "Label" }), "123")
  await user.click(dialog.getByRole("button", { name: "Add" }))
  expect(dialog.getByText("Use at least one letter, so the label can make a name in code.")).toBeInTheDocument()
  await user.clear(dialog.getByRole("textbox", { name: "Label" }))
  await user.type(dialog.getByRole("textbox", { name: "Label" }), "Blog posts")
  await user.click(dialog.getByRole("button", { name: "Add" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.blogPosts" }))
  const added = list.getByRole("link", { name: /^Blog posts/ })
  expect(added).toHaveAttribute("aria-current", "page")
  expect(added).toHaveTextContent("Unsaved")
  expect(screen.queryByText(RENAME_NOTE)).toBeNull()

  const label = screen.getByRole("textbox", { name: "Label" })
  const name = screen.getByRole("textbox", { name: "Name in code" })
  expect(label).toHaveValue("Blog posts")
  expect(name).toHaveValue("blogPosts")

  await user.clear(label)
  await user.type(label, "Café menu")
  expect(name).toHaveValue("cafeMenu")
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.cafeMenu" }))
  expect(list.getByRole("link", { name: /^Café menu/ })).toHaveAttribute("aria-current", "page")

  await user.clear(name)
  await user.type(name, "menu")
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.menu" }))
  await user.clear(label)
  await user.type(label, "Drinks")
  expect(name).toHaveValue("menu")
  expect(list.getByRole("link", { name: /^Drinks/ })).toHaveAttribute("aria-current", "page")
  expect(router.state.location.search).toEqual({ type: "collections.menu" })
})

it("a name in code that starts with a digit or repeats another is not used", async () => {
  const user = userEvent.setup()
  serve()
  const { router } = await open("/admin/content-types?type=collections.authors")
  await types()
  const name = screen.getByRole("textbox", { name: "Name in code" })

  await user.clear(name)
  expect(screen.getByText("Name in code must start with a lowercase letter and use up to 30 letters and digits")).toBeInTheDocument()
  await user.type(name, "1")
  expect(name).toHaveValue("1")
  expect(name).toHaveAttribute("aria-invalid", "true")
  expect(screen.getByText("Name in code must start with a lowercase letter and use up to 30 letters and digits")).toBeInTheDocument()
  expect(router.state.location.search).toEqual({ type: "collections.authors" })

  await user.clear(name)
  await user.paste("news")
  expect(screen.getByText("Another collection or singleton is already called news")).toBeInTheDocument()
  expect(router.state.location.search).toEqual({ type: "collections.authors" })

  // Leaving the input puts back the name in use
  await user.tab()
  expect(name).toHaveValue("authors")
  expect(name).not.toHaveAttribute("aria-invalid")

  // A name the schema refuses for another reason is used, and the schema's issue shows
  await user.clear(name)
  await user.paste("then")
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.then" }))
  expect(screen.getByText("Name in code is a reserved name")).toBeInTheDocument()

  await user.clear(name)
  await user.type(name, "writers")
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.writers" }))
  // The relations that pointed at it follow
  await user.click((await types()).getByRole("link", { name: /^News/ }))
  expect(row("Author")).toHaveTextContent("One Writer")
})

it("deleting a referenced collection shows who uses it", async () => {
  const user = userEvent.setup()
  serve()
  const { router } = await open("/admin/content-types?type=collections.authors")
  const list = await types()

  await user.click(screen.getByRole("button", { name: "Delete collection" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.getByRole("alert")).toHaveTextContent("Change or delete Author on News, Reviewers on News first.")
  expect(list.getByRole("link", { name: /^Authors/ })).toBeInTheDocument()

  // One that nothing uses goes, after asking
  await user.click(list.getByRole("link", { name: /^Site settings/ }))
  await user.click(screen.getByRole("button", { name: "Delete singleton" }))
  const dialog = within(screen.getByRole("dialog", { name: "Delete Site settings?" }))
  await user.click(dialog.getByRole("button", { name: "Delete" }))
  expect(list.queryByRole("link", { name: /^Site settings/ })).toBeNull()
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.news" }))
})

it("leaving with unsaved changes asks first", async () => {
  const user = userEvent.setup()
  serve(dev, { handlers: { "POST /api/content/news/query": { data: [] }, "POST /api/content/news/query/count": { data: 0 } } })
  const { router } = await open("/admin/content-types")
  const list = await types()
  const sidebar = within(screen.getByRole("navigation", { name: "Main" }))

  // News has no label of its own, so the input starts empty, with the name in words as a hint
  expect(screen.getByRole("textbox", { name: "Label" })).toHaveAttribute("placeholder", "News")
  await user.type(screen.getByRole("textbox", { name: "Label" }), "Latest news")
  // Moving around inside the builder doesn't ask
  await user.click(list.getByRole("link", { name: /^Authors/ }))
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "collections.authors" }))
  expect(screen.queryByRole("dialog")).toBeNull()

  await user.click(sidebar.getByRole("link", { name: "News" }))
  const dialog = within(await screen.findByRole("dialog", { name: "Leave without saving?" }))
  expect(dialog.getByText("Your unsaved changes will be lost.")).toBeInTheDocument()
  await user.click(dialog.getByRole("button", { name: "Stay" }))
  expect(router.state.location.pathname).toBe("/content-types")
  expect(list.getByRole("link", { name: /^Latest news,/ })).toBeInTheDocument()

  await user.click(sidebar.getByRole("link", { name: "News" }))
  await user.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Leave" }))
  await waitFor(() => expect(router.state.location.pathname).toBe("/c/news"))
})

it("a failed or changed refresh of the state keeps the working copy", async () => {
  const user = userEvent.setup()
  let answer: Reply = { data: dev }
  serve(dev, { handlers: { "GET /api/schema/state": () => answer } })
  const { queryClient } = await open("/admin/content-types")
  await types()
  await user.type(screen.getByRole("textbox", { name: "Label" }), "Latest news")

  // As when the window gets focus again while the server restarts
  answer = { status: 503, error: { code: "network", message: "Could not reach the server." } }
  await act(() => queryClient.refetchQueries({ queryKey: ["schema-state"] }))
  expect(await screen.findByText("Could not reach the server. Your unsaved changes are kept.")).toBeInTheDocument()
  expect(screen.getByRole("textbox", { name: "Label" })).toHaveValue("Latest news")
  expect(screen.getByRole("navigation", { name: "Types" })).toBeInTheDocument()

  // A newer schema from the server doesn't replace the changes either
  answer = { data: { ...dev, schema: { collections: { other: { id: "c_other", fields: {} } } } } }
  await act(() => queryClient.refetchQueries({ queryKey: ["schema-state"] }))
  await waitFor(() => expect(screen.queryByText(/Your unsaved changes are kept/)).toBeNull())
  expect(screen.getByRole("textbox", { name: "Label" })).toHaveValue("Latest news")
  expect((await types()).queryByRole("link", { name: /^Other/ })).toBeNull()
})

it.each([
  ["authors", "One Author"],
  ["categories", "One Category"],
  ["movies", "One Movie"],
  ["statuses", "One Status"],
  ["courses", "One Course"],
  ["addresses", "One Address"],
  ["matches", "One Match"],
  ["news", "One News"],
])("a relation to %s reads %s", (to, summary) => {
  const target = { collections: { [to]: { fields: {} } } }
  expect(summaryOf({ type: "relation", to }, {}, target)).toBe(summary)
})

it("sets a type's preview page, with buttons for the fields that fit in an address", async () => {
  const user = userEvent.setup()
  serve()
  await open("/admin/content-types?type=collections.news")
  const list = await types()
  const box = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Preview page" })
  expect(box()).toHaveValue("")
  expect(box()).toHaveAttribute("placeholder", "/news/{slug}")
  const fields = within(screen.getByRole("group", { name: "Add a field to the preview page" }))
  expect(fields.getAllByRole("button").map((button) => button.textContent)).toEqual(["{id}", "{title}", "{slug}", "{category}"])

  await user.type(box(), "/a//c")
  box().setSelectionRange(3, 3)
  await user.click(fields.getByRole("button", { name: "Add {slug}" }))
  expect(box()).toHaveValue("/a/{slug}/c")
  expect(box()).toHaveFocus()
  expect(box().selectionStart).toBe(9)
  expect(screen.getByText("1 unsaved change")).toBeInTheDocument()

  await user.clear(box())
  await user.type(box(), "/{{sluug}")
  expect(box()).toBeInvalid()
  expect(box()).toHaveAccessibleDescription(/Preview page has no field "sluug"/)
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled()
  await user.clear(box())
  expect(box()).toBeValid()
  expect(screen.queryByText("1 unsaved change")).toBeNull()

  await user.click(list.getByRole("link", { name: /^Site settings/ }))
  await waitFor(() => expect(box()).toHaveAttribute("placeholder", "/"))
  expect(screen.queryByRole("button", { name: "Add {id}" })).toBeNull()
  await user.click(list.getByRole("link", { name: /^Hero/ }))
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Name in code" })).toHaveValue("hero"))
  expect(screen.queryByRole("textbox", { name: "Preview page" })).toBeNull()
})
