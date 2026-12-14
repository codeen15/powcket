import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner } from "./fetch.ts"

// The whole set is slow to draw in jsdom
vi.mock("../src/components/icons.ts", async (original) => ({
  ...(await original<typeof import("../src/components/icons.ts")>()),
  loadIconNames: async () => ["acorn", "user", "users"],
}))

afterEach(() => vi.unstubAllGlobals())

const field = { title: { id: "f_title", type: "text" } }
const plain = {
  collections: {
    news: { id: "c_news", icon: "newspaper", fields: field },
    topics: { id: "c_topics", label: "Subjects", fields: field },
    people: { id: "c_people", fields: field },
  },
  singletons: { newsPage: { id: "s_page", fields: field } },
  blocks: { hero: { id: "b_hero", fields: field } },
}
const schema = {
  ...plain,
  menu: [
    { label: "News", icon: "newspaper", items: ["news", "topics", "newsPage"] },
    { label: "Company", items: ["people"] },
  ],
}

async function open(url: string, served: object = schema, lock: object | null = null) {
  const state = { schema: served, revision: "r_abcd", mode: lock ? "production" : "dev", file: "/srv/site/powcket.schema.ts", lock }
  const mock = mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": { data: served },
    "GET /api/schema/state": { data: state },
    "POST /api/schema/check": { data: { changes: ["Change the menu groups"], losses: [], blocked: [], warnings: [] } },
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  await screen.findByRole("navigation", { name: "Types" })
  /** Saves as far as the summary, and gives the menu the server was asked about. */
  const sentMenu = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }))
    await screen.findByRole("dialog", { name: "Save changes?" })
    const call = mock.mock.calls.findLast(([address]) => String(address).includes("/api/schema/check"))!
    return JSON.parse(String(call[1]!.body)).schema.menu
  }
  return { router, user: userEvent.setup(), sentMenu }
}

const PANEL = "/admin/content-types?type=menu"
const group = (name: string) => within(screen.getByRole("listitem", { name }))
const groupNames = () => screen.getAllByRole("textbox", { name: "Group name" }).map((input) => (input as HTMLInputElement).value)
const typesIn = (name: string) =>
  within(group(name).getByRole("list", { name: `Types in ${name}` })).getAllByRole("listitem").map((item) => item.textContent)
const button = (name: string) => screen.getByRole("button", { name })

it("is the first link of Content types, and shows the groups with their types", async () => {
  const { router, user } = await open("/admin/content-types")
  const link = within(screen.getByRole("navigation", { name: "Types" })).getAllByRole("link")[0]!
  expect(link).toHaveTextContent("Menu groups, 2 groups")
  await user.click(link)
  await waitFor(() => expect(router.state.location.search).toEqual({ type: "menu" }))
  expect(link).toHaveAttribute("aria-current", "page")
  expect(await screen.findByRole("heading", { name: "Menu groups" })).toBeInTheDocument()
  expect(groupNames()).toEqual(["News", "Company"])
  expect(typesIn("News")).toEqual(["News", "Subjects", "News page"])
  expect(screen.getByText("Every collection and singleton is in a group.")).toBeInTheDocument()
  expect(screen.queryByRole("complementary", { name: "Field settings" })).toBeNull()
})

it("makes the first group, with types, and sends it", async () => {
  const { user, sentMenu } = await open(PANEL, plain)
  expect(screen.getByText(/No groups yet/)).toBeInTheDocument()
  await user.click(button("New group"))
  const asked = within(screen.getByRole("dialog", { name: "New group" }))
  await user.click(asked.getByRole("button", { name: "Add" }))
  expect(asked.getByText("Enter a name.")).toBeInTheDocument()
  await user.type(asked.getByRole("textbox", { name: "Name" }), "News{Enter}")

  const add = await screen.findByRole("button", { name: "Add types to News" })
  expect(add).toHaveFocus()
  await user.click(add)
  const dialog = within(screen.getByRole("dialog", { name: "Add types to News" }))
  expect(dialog.getAllByRole("checkbox")).toHaveLength(4)
  expect(dialog.getByRole("button", { name: "Add" })).toBeDisabled()
  await user.click(dialog.getByRole("checkbox", { name: "News page" }))
  await user.click(dialog.getByRole("checkbox", { name: "News" }))
  await user.click(dialog.getByRole("button", { name: "Add" }))
  expect(typesIn("News")).toEqual(["News", "News page"])
  expect(screen.getByText("Not in a group: Subjects, People")).toBeInTheDocument()
  expect(screen.getByText("1 unsaved change")).toBeInTheDocument()
  expect(await sentMenu()).toEqual([{ label: "News", items: ["news", "newsPage"] }])
})

it("doesn't make a second group with the same name", async () => {
  const { user } = await open(PANEL)
  await user.click(button("New group"))
  const asked = within(screen.getByRole("dialog", { name: "New group" }))
  await user.type(asked.getByRole("textbox", { name: "Name" }), " News {Enter}")
  expect(asked.getByText("Another group has this name.")).toBeInTheDocument()
})

it("moves a type here from another group", async () => {
  const { user } = await open(PANEL)
  await user.click(button("Add types to Company"))
  const dialog = within(screen.getByRole("dialog", { name: "Add types to Company" }))
  await user.click(dialog.getByRole("checkbox", { name: /^Subjects.*in News$/ }))
  await user.click(dialog.getByRole("button", { name: "Add" }))
  expect(typesIn("News")).toEqual(["News", "News page"])
  expect(typesIn("Company")).toEqual(["People", "Subjects"])
  expect(button("Add types to Company")).toHaveFocus()
})

it("renames a group letter by letter, through names that can't be saved", async () => {
  const { user, sentMenu } = await open(PANEL)
  const name = screen.getAllByRole("textbox", { name: "Group name" })[1]!
  await user.clear(name)
  expect(name).toHaveFocus()
  expect(name).toBeInvalid()
  expect(screen.getByText("Enter a name.")).toBeInTheDocument()
  expect(button("Save changes")).toBeDisabled()

  await user.type(name, "News")
  expect(name).toHaveFocus()
  expect(screen.getByText("Another group has this name.")).toBeInTheDocument()
  await user.type(name, "room")
  expect(name).toBeValid()
  expect(name).toHaveFocus()
  expect((await sentMenu())[1]).toEqual({ label: "Newsroom", items: ["people"] })
})

it("changes a group's icon", async () => {
  const { user, sentMenu } = await open(PANEL)
  await user.click(button("Icon of Company: Default"))
  await user.type(await screen.findByRole("searchbox", { name: "Search icons" }), "users")
  await user.click(await screen.findByRole("button", { name: "users" }))
  expect(button("Icon of Company: users")).toHaveFocus()
  expect((await sentMenu())[1]).toEqual({ label: "Company", icon: "users", items: ["people"] })
})

it("takes a type out of a group, and focus goes to the next one", async () => {
  const { user } = await open(PANEL)
  await user.click(button("Take Subjects out of News"))
  expect(typesIn("News")).toEqual(["News", "News page"])
  expect(button("Take News page out of News")).toHaveFocus()
  await user.click(button("Take News page out of News"))
  expect(button("Take News out of News")).toHaveFocus()
  await user.click(button("Take News out of News"))
  expect(button("Add types to News")).toHaveFocus()
  expect(group("News").getByText(/No types yet/)).toBeInTheDocument()
  expect(screen.getByText("Not in a group: News, Subjects, News page")).toBeInTheDocument()
})

it("deletes a group without asking, and keeps its types", async () => {
  const { user, sentMenu } = await open(PANEL)
  await user.click(button("Delete News"))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(groupNames()).toEqual(["Company"])
  expect(button("Delete Company")).toHaveFocus()
  expect(screen.getByText("Not in a group: News, Subjects, News page")).toBeInTheDocument()
  expect(await sentMenu()).toEqual([schema.menu[1]])
  await user.click(button("Cancel"))
  await user.click(button("Delete Company"))
  expect(button("New group")).toHaveFocus()
})

it("discarding brings the saved groups back", async () => {
  const { user } = await open(PANEL)
  await user.click(button("Delete News"))
  await user.click(button("Discard"))
  await user.click(within(screen.getByRole("dialog", { name: "Discard changes?" })).getByRole("button", { name: "Discard" }))
  expect(groupNames()).toEqual(["News", "Company"])
})

it("shows everything but changes nothing while locked", async () => {
  await open(PANEL, schema, { locked: true, changedBy: null, changedAt: null })
  expect(groupNames()).toEqual(["News", "Company"])
  const names = ["New group", "Delete News", "Move group News", "Move News page", "Add types to News", "Take Subjects out of News", "Icon of Company: Default"]
  for (const name of names) expect(button(name)).toBeDisabled()
  for (const input of screen.getAllByRole("textbox", { name: "Group name" })) expect(input).toBeDisabled()
})

it("moves a type in its group with the keyboard", async () => {
  // jsdom does no layout, so give each row a place
  const original = Element.prototype.getBoundingClientRect
  const scroll = Element.prototype.scrollIntoView
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const at = [...document.querySelectorAll("[data-menu-type]")].indexOf(this)
    if (at === -1) return original.call(this)
    const top = at * 40
    return { x: 0, y: top, top, left: 0, right: 400, bottom: top + 36, width: 400, height: 36, toJSON: () => ({}) } as DOMRect
  }
  Element.prototype.scrollIntoView = () => {}
  try {
    const { user, sentMenu } = await open(PANEL)
    const live = () => screen.getAllByRole("status").map((region) => region.textContent).join(" | ")
    const handle = button("Move Subjects")
    expect(handle).toHaveAccessibleDescription(/To move a type/)
    handle.focus()
    await user.keyboard(" ")
    await waitFor(() => expect(live()).toContain("Picked up Subjects at position 2 of 3"))
    await user.keyboard("{ArrowUp}")
    await waitFor(() => expect(live()).toContain("Subjects is at position 1 of 3"))
    await user.keyboard(" ")
    await waitFor(() => expect(typesIn("News")).toEqual(["Subjects", "News", "News page"]))
    expect(button("Move Subjects")).toHaveFocus()
    expect((await sentMenu())[0].items).toEqual(["topics", "news", "newsPage"])
  } finally {
    Element.prototype.getBoundingClientRect = original
    Element.prototype.scrollIntoView = scroll
  }
})

it("chooses a type's group from the type itself", async () => {
  const { user, sentMenu } = await open("/admin/content-types?type=collections.topics")
  const choice = await screen.findByRole("combobox", { name: "Menu group" })
  expect(choice).toHaveDisplayValue("News")
  expect(within(choice).getAllByRole("option").map((option) => option.textContent)).toEqual(["None", "News", "Company"])
  await user.selectOptions(choice, "None")
  expect(choice).toHaveDisplayValue("None")
  await user.selectOptions(choice, "Company")
  expect((await sentMenu()).map((each: { items: string[] }) => each.items)).toEqual([
    ["news", "newsPage"],
    ["people", "topics"],
  ])
})

it("makes a new group from a type, and keeps the type in it through a new name", async () => {
  const { user, sentMenu } = await open("/admin/content-types?type=collections.people", plain)
  await user.click(await screen.findByRole("button", { name: "New group" }))
  await user.type(within(screen.getByRole("dialog", { name: "New group" })).getByRole("textbox", { name: "Name" }), "Company{Enter}")
  expect(screen.getByRole("combobox", { name: "Menu group" })).toHaveDisplayValue("Company")
  const name = screen.getByRole("textbox", { name: "Name in code" })
  await user.clear(name)
  await user.type(name, "staff")
  expect(screen.getByRole("combobox", { name: "Menu group" })).toHaveDisplayValue("Company")
  expect(await sentMenu()).toEqual([{ label: "Company", items: ["staff"] }])
})

it("offers no menu group for a block", async () => {
  await open("/admin/content-types?type=blocks.hero")
  expect(await screen.findByRole("heading", { name: "Hero" })).toBeInTheDocument()
  expect(screen.queryByRole("combobox", { name: "Menu group" })).toBeNull()
})
