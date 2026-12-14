import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { refreshSchema } from "../src/schema/useSchema.ts"
import { mockFetch, owner } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const editor = { ...owner, id: "u2", name: "Eli", email: "eli@example.com", role: "editor" }
const schema = {
  collections: { posts: { icon: "newspaper", fields: { title: { type: "text" } } }, pages: { fields: {} } },
  singletons: { siteSettings: { fields: {} } },
}
const signedIn = (user = owner) => ({
  "GET /api/auth": { data: { needsSetup: false, user } },
  "GET /api/schema": { data: schema },
  "GET /api/schema/state": { data: { schema, revision: null, mode: "dev", file: "powcket.schema.ts", lock: null } },
})

async function open(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  const { unmount } = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { router, queryClient, unmount }
}

const sidebar = async () => within(await screen.findByRole("navigation", { name: "Main" }))

it("lists collections and singletons in schema order, with the current page marked", async () => {
  mockFetch(signedIn())
  await open("/admin/c/pages")
  const nav = await sidebar()
  const names = nav.getAllByRole("link").map((link) => link.textContent)
  expect(names).toEqual(["Posts", "Pages", "Site settings", "Media", "Content types", "Releases", "Settings"])
  expect(nav.getByRole("link", { name: "Pages" })).toHaveAttribute("aria-current", "page")
  expect(nav.getByRole("link", { name: "Posts" })).not.toHaveAttribute("aria-current")
  expect(nav.getByText("Collections")).toBeInTheDocument()
  expect(nav.getByText("Singletons")).toBeInTheDocument()
})

const grouped = {
  collections: { posts: { icon: "newspaper", fields: {} }, topics: { fields: {} }, people: { fields: {} } },
  singletons: { siteSettings: { fields: {} } },
  menu: [
    { label: "Company", items: ["siteSettings", "people"] },
    { label: "News", icon: "newspaper", items: ["posts"] },
    { label: "Later", items: [] },
  ],
}
const withGroups = { ...signedIn(), "GET /api/schema": { data: grouped } }
const linksIn = (nav: Awaited<ReturnType<typeof sidebar>>) => nav.getAllByRole("link").map((link) => link.textContent)

it("shows groups first, closed, and then the types in no group", async () => {
  mockFetch(withGroups)
  await open("/admin/media")
  const nav = await sidebar()
  const groups = nav.getAllByRole("button")
  expect(groups.map((group) => group.textContent)).toEqual(["Company", "News"])
  for (const group of groups) expect(group).toHaveAttribute("aria-expanded", "false")
  expect(linksIn(nav)).toEqual(["Topics", "Media", "Content types", "Releases", "Settings"])
  expect(nav.getByText("Collections")).toBeInTheDocument()
  expect(nav.queryByText("Singletons")).toBeNull()
})

it("opens and closes a group with the keyboard, and remembers it", async () => {
  mockFetch(withGroups)
  const first = await open("/admin/media")
  const user = userEvent.setup()
  const company = (await sidebar()).getByRole("button", { name: "Company" })
  company.focus()
  await user.keyboard("{Enter}")
  expect(company).toHaveAttribute("aria-expanded", "true")
  expect(company).toHaveFocus()
  const inside = within(screen.getByRole("group", { name: "Company" }))
  expect(inside.getAllByRole("link").map((link) => link.textContent)).toEqual(["Site settings", "People"])

  first.unmount()
  await open("/admin/media")
  const again = (await sidebar()).getByRole("button", { name: "Company" })
  expect(again).toHaveAttribute("aria-expanded", "true")
  await user.click(again)
  expect(again).toHaveAttribute("aria-expanded", "false")
  expect(screen.queryByRole("link", { name: "People" })).toBeNull()
})

it("opens the group of the page a person goes to, without remembering it", async () => {
  mockFetch(withGroups)
  const { router, unmount } = await open("/admin/c/people")
  const nav = await sidebar()
  const company = nav.getByRole("button", { name: "Company" })
  expect(company).toHaveAttribute("aria-expanded", "true")
  expect(company).not.toHaveAttribute("aria-current")
  expect(nav.getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page")

  await router.navigate({ to: "/c/$collection", params: { collection: "posts" } })
  await waitFor(() => expect(nav.getByRole("button", { name: "News" })).toHaveAttribute("aria-expanded", "true"))
  // It stays open while the admin does, so the menu doesn't move under the pointer
  expect(company).toHaveAttribute("aria-expanded", "true")

  unmount()
  await open("/admin/media")
  for (const group of (await sidebar()).getAllByRole("button")) expect(group).toHaveAttribute("aria-expanded", "false")
})

it("marks a closed group that holds the current page", async () => {
  mockFetch(withGroups)
  const { router } = await open("/admin/c/people")
  const nav = await sidebar()
  const company = nav.getByRole("button", { name: "Company" })
  await userEvent.click(company)
  expect(company).toHaveAttribute("aria-expanded", "false")
  expect(company).toHaveAttribute("aria-current", "true")
  expect(nav.getByRole("button", { name: "News" })).not.toHaveAttribute("aria-current")
  // Another type of the same group opens it again
  await router.navigate({ to: "/s/$singleton", params: { singleton: "siteSettings" } })
  await waitFor(() => expect(company).toHaveAttribute("aria-expanded", "true"))
})

it("works without the browser's storage", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  try {
    mockFetch(withGroups)
    await open("/admin/media")
    const company = (await sidebar()).getByRole("button", { name: "Company" })
    await userEvent.click(company)
    expect(company).toHaveAttribute("aria-expanded", "true")
  } finally {
    vi.restoreAllMocks()
  }
})

it("ignores storage that isn't a list of names", async () => {
  mockFetch(withGroups)
  for (const stored of ["{", "null", "3", '["Company", 4]']) {
    localStorage.setItem("powcket-menu", stored)
    const { unmount } = await open("/admin/media")
    expect((await sidebar()).getByRole("button", { name: "News" })).toHaveAttribute("aria-expanded", "false")
    unmount()
  }
})

it("starts on the first type in the menu", async () => {
  mockFetch(withGroups)
  const { router } = await open("/admin/")
  await waitFor(() => expect(router.state.location.pathname).toBe("/s/siteSettings"))
})

it("keeps a long name on one line, with the whole name on hover", async () => {
  const long = { collections: { internationalResearchPartnerships: { fields: {} } } }
  mockFetch({ ...signedIn(), "GET /api/schema": { data: long } })
  await open("/admin/media")
  const nav = await sidebar()
  const name = "International research partnerships"
  expect(nav.getByRole("link", { name })).toBeInTheDocument()
  expect(nav.getByText(name)).toHaveClass("truncate")
  expect(nav.getByTitle(name)).toBeInTheDocument()
})

it("marks a singleton and the content types page as current", async () => {
  mockFetch(signedIn())
  const { router } = await open("/admin/s/siteSettings")
  const nav = await sidebar()
  expect(nav.getByRole("link", { name: "Site settings" })).toHaveAttribute("aria-current", "page")
  await router.navigate({ to: "/content-types" })
  await waitFor(() => expect(nav.getByRole("link", { name: "Content types" })).toHaveAttribute("aria-current", "page"))
  expect(await screen.findByRole("heading", { name: "Content types" })).toBeInTheDocument()
  expect(await screen.findByRole("navigation", { name: "Types" })).toBeInTheDocument()
})

it.each([owner, editor])("links to Media for an $role", async (user) => {
  mockFetch(signedIn(user))
  await open("/admin/c/posts")
  const nav = await sidebar()
  expect(nav.getByRole("link", { name: "Media" })).toHaveAttribute("href", "/admin/media")
  expect(nav.queryByText("Soon")).toBeNull()
})

it("hides Content types from editors, and from the address", async () => {
  mockFetch(signedIn(editor))
  await open("/admin/c/posts")
  const nav = await sidebar()
  expect(nav.queryByRole("link", { name: "Content types" })).toBeNull()
  expect(nav.getByRole("link", { name: "Posts" })).toBeInTheDocument()
})

it("opens the account menu with the name, role and theme, and closes it with Escape", async () => {
  mockFetch(signedIn())
  await open("/admin/c/posts")
  const user = userEvent.setup()
  const trigger = await screen.findByRole("button", { name: /Ada/ })
  expect(trigger).toHaveAttribute("aria-expanded", "false")
  expect(trigger).toHaveTextContent("Owner")
  await user.click(trigger)
  expect(trigger).toHaveAttribute("aria-expanded", "true")
  expect(screen.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true")
  expect(screen.getByRole("button", { name: "Log out" })).toBeInTheDocument()
  await user.keyboard("{Escape}")
  expect(trigger).toHaveAttribute("aria-expanded", "false")
  expect(screen.queryByRole("button", { name: "Log out" })).toBeNull()
  expect(trigger).toHaveFocus()
})

it("saves and applies the theme choice", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  mockFetch(signedIn())
  await open("/admin/c/posts")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Dark" }))
  expect(document.documentElement.dataset.theme).toBe("dark")
  expect(localStorage.getItem("powcket-theme")).toBe("dark")
  expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true")
})

it("logs out, forgets who was logged in and goes to the login page", async () => {
  let loggedOut = false
  const mock = mockFetch({
    ...signedIn(),
    "GET /api/auth": () => ({ data: { needsSetup: false, user: loggedOut ? null : owner } }),
    "POST /api/auth/logout": () => {
      loggedOut = true
      return { data: null }
    },
  })
  const { router, queryClient } = await open("/admin/c/posts")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument()
  expect(router.history.location.pathname).toBe("/admin/login")
  expect(queryClient.getQueryData(["auth"])).toMatchObject({ user: null })
  expect(mock).toHaveBeenCalledWith("/api/auth/logout", expect.objectContaining({ method: "POST" }))
})

it("forgets everything the last person saw when logging out, so the next login fetches it again", async () => {
  let who: typeof owner | null = owner
  let gate: Promise<void> | null = null
  let release = () => {}
  const row = (title: string) => ({
    id: "e1",
    title,
    version: 1,
    publishedVersion: null,
    updatedBy: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    publishedAt: null,
  })
  mockFetch({
    "GET /api/auth": () => ({ data: { needsSetup: false, user: who } }),
    "GET /api/schema": { data: schema },
    "POST /api/content/posts/query": () => ({ data: [row(who === owner ? "Owner's secret plan" : "Eli's post")] }),
    "POST /api/content/posts/query/count": { data: 1 },
    "POST /api/auth/logout": () => {
      who = null
      return { data: null }
    },
    "POST /api/auth/login": () => {
      who = editor
      return { data: editor }
    },
  })
  // Once the next person has logged in, their list waits until the test lets it through.
  const answer = globalThis.fetch
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (gate && String(input) === "/api/content/posts/query") await gate
    return answer(input, init)
  })
  await open("/admin/c/posts")
  const user = userEvent.setup()
  expect(await screen.findByText("Owner's secret plan")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  await screen.findByRole("heading", { name: "Log in" })

  gate = new Promise<void>((resolve) => (release = resolve))
  await user.type(screen.getByLabelText("Email"), "eli@example.com")
  await user.type(screen.getByLabelText("Password"), "password")
  await user.click(screen.getByRole("button", { name: "Log in" }))
  expect(await screen.findByRole("button", { name: /Eli/ })).toBeInTheDocument()
  expect(await screen.findByText("Loading entries")).toBeInTheDocument()
  expect(screen.queryByText("Owner's secret plan")).toBeNull()
  release()
  expect(await screen.findByText("Eli's post")).toBeInTheDocument()
  expect(screen.queryByText("Owner's secret plan")).toBeNull()
})

it("keeps login and join outside the shell", async () => {
  mockFetch({ "GET /api/auth": { data: { needsSetup: false, user: null } } })
  await open("/admin/login")
  expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument()
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull()
})

it("reads the schema again when asked, and the sidebar follows", async () => {
  let current: unknown = schema
  mockFetch({ ...signedIn(), "GET /api/schema": () => ({ data: current }) })
  const { queryClient } = await open("/admin/c/posts")
  const nav = await sidebar()
  expect(nav.queryByRole("link", { name: "Authors" })).toBeNull()
  current = { ...schema, collections: { ...schema.collections, authors: { fields: {} } } }
  await refreshSchema(queryClient)
  expect(await nav.findByRole("link", { name: "Authors" })).toBeInTheDocument()
})
