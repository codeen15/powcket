import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const schema = {
  collections: {
    news: {
      icon: "newspaper",
      fields: {
        title: { type: "text", required: true },
        category: { type: "select", options: ["Company", "Network", "Product"] },
        region: { type: "select", options: ["North", "South"] },
        kind: { type: "select", options: ["Short", "Long"] },
        body: { type: "richtext" },
      },
    },
  },
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const entry = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id,
  title,
  category: "Network",
  region: "North",
  kind: "Short",
  version: 3,
  publishedVersion: 3,
  updatedBy: { kind: "user", name: "Aisyah" },
  createdAt: minutesAgo(500),
  updatedAt: minutesAgo(4),
  publishedAt: null,
  ...extra,
})

const two = [entry("a1", "Fibre rollout"), entry("b2", "Office opens", { version: 5, publishedVersion: null })]

type Body = { where?: Record<string, unknown>; status?: string; orderBy?: unknown; limit?: number; offset?: number }
const signedIn: Record<string, Handler> = {
  "GET /api/auth": { data: { needsSetup: false, user: owner } },
  "GET /api/schema": { data: schema },
}

function serve(rows: unknown[] | ((body: Body) => unknown[]), total?: number | ((body: Body) => number), extra: Record<string, Handler> = {}) {
  const list = typeof rows === "function" ? rows : () => rows
  return mockFetch({
    ...signedIn,
    "POST /api/content/news/query": ({ body }) => ({ data: list(body) }),
    "POST /api/content/news/query/count": ({ body }) => ({
      data: typeof total === "function" ? total(body) : (total ?? list(body).length),
    }),
    ...extra,
  })
}

const bodies = (mock: ReturnType<typeof mockFetch>, path: string): Body[] =>
  mock.mock.calls.filter(([url, init]) => url === path && (init as RequestInit).method === "POST").map(([, init]) => JSON.parse((init as RequestInit).body as string))

async function open(url = "/admin/c/news") {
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

const table = async () => within(await screen.findByRole("table"))

it("shows the title, at most two select fields, the status and the update time", async () => {
  serve(two, 2)
  await open()
  const t = await table()
  const headers = (await t.findAllByRole("columnheader")).map((header) => header.textContent)
  expect(headers).toEqual(["", "Title", "Category", "Region", "Status", "Updated"])
  expect(t.getByText("Fibre rollout")).toBeInTheDocument()
  expect(t.getByText("Published")).toBeInTheDocument()
  expect(t.getByText("Draft")).toBeInTheDocument()
  expect(screen.getByRole("heading", { name: /News/ })).toBeInTheDocument()
  expect(screen.getByText("2 entries")).toBeInTheDocument()
})

it("shows the time with who made the change beneath it", async () => {
  serve([two[0]], 1)
  await open()
  const row = within(await screen.findByRole("row", { name: /Fibre rollout/ }))
  expect(row.getByText(/^4 min\.? ago$/)).toBeInTheDocument()
  expect(row.getByText("Aisyah")).toBeInTheDocument()
})

it("sends one request 250 ms after the last key", async () => {
  const mock = serve([], 0)
  const { router } = await open()
  await screen.findByText("No entries yet")
  const before = bodies(mock, "/api/content/news/query").length
  const user = userEvent.setup()
  await user.type(screen.getByRole("searchbox", { name: "Search titles" }), "fib")
  expect(bodies(mock, "/api/content/news/query")).toHaveLength(before)
  await waitFor(() => expect(bodies(mock, "/api/content/news/query")).toHaveLength(before + 1), { timeout: 1000 })
  expect(bodies(mock, "/api/content/news/query").at(-1)?.where).toEqual({ title: { contains: "fib" } })
  expect(bodies(mock, "/api/content/news/query/count").at(-1)?.where).toEqual({ title: { contains: "fib" } })
  expect(router.history.location.search).toBe("?q=fib")
})

it("does not add a history entry for each pause in typing a search", async () => {
  serve([], 0)
  const { router } = await open()
  await screen.findByText("No entries yet")
  const before = router.history.length
  const user = userEvent.setup()
  const search = screen.getByRole("searchbox", { name: "Search titles" })
  await user.type(search, "fib")
  await waitFor(() => expect(router.history.location.search).toBe("?q=fib"), { timeout: 1000 })
  await user.type(search, "re")
  await waitFor(() => expect(router.history.location.search).toBe("?q=fibre"), { timeout: 1000 })
  await user.clear(search)
  await waitFor(() => expect(router.history.location.search).toBe(""), { timeout: 1000 })
  expect(router.history.length).toBe(before)
})

it("filters by a select field and by status, and counts with the same filters", async () => {
  const mock = serve(two, 2)
  await open()
  const user = userEvent.setup()
  await screen.findByRole("table")
  await user.selectOptions(screen.getByRole("combobox", { name: "Category" }), "Product")
  await waitFor(() => expect(bodies(mock, "/api/content/news/query").at(-1)?.where).toEqual({ category: "Product" }))
  await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Draft")
  await waitFor(() => expect(bodies(mock, "/api/content/news/query").at(-1)?.status).toBe("unpublished"))
  const count = bodies(mock, "/api/content/news/query/count").at(-1)
  expect(count).toMatchObject({ where: { category: "Product" }, status: "unpublished" })
  expect(count).not.toHaveProperty("limit")
})

it("offers a filter for every select field, though only two are columns", async () => {
  const mock = serve(two, 2)
  await open()
  const user = userEvent.setup()
  await screen.findByRole("table")
  expect(screen.queryByRole("columnheader", { name: "Kind" })).toBeNull()
  const kind = screen.getByRole("combobox", { name: "Kind" })
  expect(within(kind).getAllByRole("option").map((option) => option.textContent)).toEqual(["All", "Short", "Long"])
  await user.selectOptions(kind, "Long")
  await waitFor(() => expect(bodies(mock, "/api/content/news/query").at(-1)?.where).toEqual({ kind: "Long" }))
})

it("offers every status as Any, Draft, Published or Changed", async () => {
  serve(two, 2)
  await open()
  const status = await screen.findByRole("combobox", { name: "Status" })
  expect(within(status).getAllByRole("option").map((option) => option.textContent)).toEqual(["Any", "Draft", "Published", "Changed"])
})

it("welcomes an empty collection with a New entry button", async () => {
  serve([], 0)
  const { router } = await open()
  expect(await screen.findByText("No entries yet")).toBeInTheDocument()
  await userEvent.setup().click(screen.getByRole("button", { name: "New entry" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/news/new"))
})

it("says nothing matches when filters find nothing, and clears them", async () => {
  serve((body) => (body.where?.title ? [] : two), (body) => (body.where?.title ? 0 : 2))
  const { router } = await open("/admin/c/news?q=zzz&status=changed")
  expect(await screen.findByText("Nothing matches these filters")).toBeInTheDocument()
  expect(screen.queryByText("No entries yet")).toBeNull()
  await userEvent.setup().click(screen.getByRole("button", { name: "Clear filters" }))
  expect(await screen.findByText("Fibre rollout")).toBeInTheDocument()
  expect(router.history.location.search).toBe("")
  expect(screen.getByRole("searchbox", { name: "Search titles" })).toHaveValue("")
})

it("offers Publish, Unpublish and Delete once entries are selected, and confirms a delete", async () => {
  const mock = serve(two, 2, { "DELETE /api/content/news/a1": { data: null }, "DELETE /api/content/news/b2": { data: null } })
  await open()
  const user = userEvent.setup()
  await screen.findByRole("table")
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull()
  await user.click(screen.getByRole("checkbox", { name: "Select Fibre rollout" }))
  await user.click(screen.getByRole("checkbox", { name: "Select Office opens" }))
  expect(screen.getByText("2 selected")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Publish" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Unpublish" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Delete" }))
  expect(screen.getByText("Delete 2 entries? This can't be undone.")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Cancel" }))
  expect(screen.queryByText(/This can't be undone/)).toBeNull()
  expect(mock.mock.calls.some(([, init]) => (init as RequestInit).method === "DELETE")).toBe(false)

  await user.click(screen.getByRole("button", { name: "Delete" }))
  await user.click(screen.getByRole("button", { name: "Delete 2 entries" }))
  await waitFor(() => expect(mock.mock.calls.filter(([, init]) => (init as RequestInit).method === "DELETE")).toHaveLength(2))
  await waitFor(() => expect(screen.queryByText("2 selected")).toBeNull())
})

it("selects every entry on the page from the header", async () => {
  serve(two, 2)
  await open()
  const user = userEvent.setup()
  await user.click(await screen.findByRole("checkbox", { name: "Select all on this page" }))
  expect(screen.getByText("2 selected")).toBeInTheDocument()
  await user.click(screen.getByRole("checkbox", { name: "Select all on this page" }))
  expect(screen.queryByText("2 selected")).toBeNull()
})

it("publishes each entry at its loaded version and lists a stale one", async () => {
  const mock = serve(two, 2, {
    "POST /api/content/news/a1/publish": { status: 409, error: { code: "stale", message: "Changed", issues: [], version: 4, updatedBy: null } },
    "POST /api/content/news/b2/publish": { data: {} },
  })
  await open()
  const user = userEvent.setup()
  await screen.findByRole("table")
  await user.click(screen.getByRole("checkbox", { name: "Select all on this page" }))
  await user.click(screen.getByRole("button", { name: "Publish" }))
  expect(await screen.findByText("Fibre rollout: changed by someone else. Open it to check.")).toBeInTheDocument()
  expect(screen.getByText("Published 1 entry.")).toBeInTheDocument()
  const publishes = mock.mock.calls.filter(([url]) => String(url).endsWith("/publish")).map(([url, init]) => [url, JSON.parse((init as RequestInit).body as string)])
  expect(publishes).toEqual([
    ["/api/content/news/a1/publish", { version: 3 }],
    ["/api/content/news/b2/publish", { version: 5 }],
  ])
  // The list and the total are read again afterwards.
  await waitFor(() => expect(bodies(mock, "/api/content/news/query").length).toBeGreaterThan(1))
  expect(bodies(mock, "/api/content/news/query/count").length).toBeGreaterThan(1)
})

it("unpublishes each selected entry in turn", async () => {
  const mock = serve(two, 2, {
    "POST /api/content/news/a1/unpublish": { data: {} },
    "POST /api/content/news/b2/unpublish": { data: {} },
  })
  await open()
  const user = userEvent.setup()
  await user.click(await screen.findByRole("checkbox", { name: "Select all on this page" }))
  await user.click(screen.getByRole("button", { name: "Unpublish" }))
  expect(await screen.findByText("Unpublished 2 entries.")).toBeInTheDocument()
  expect(mock.mock.calls.filter(([url]) => String(url).endsWith("/unpublish")).map(([url]) => url)).toEqual([
    "/api/content/news/a1/unpublish",
    "/api/content/news/b2/unpublish",
  ])
})

it("sorts from the Title and Updated headers, and reverses on a second click", async () => {
  const mock = serve(two, 2)
  const { router } = await open()
  const user = userEvent.setup()
  await screen.findByRole("table")
  expect(screen.getByRole("columnheader", { name: "Updated" })).toHaveAttribute("aria-sort", "descending")
  await user.click(screen.getByRole("button", { name: "Title" }))
  await waitFor(() => expect(router.history.location.search).toBe("?sort=title"))
  expect(screen.getByRole("columnheader", { name: "Title" })).toHaveAttribute("aria-sort", "ascending")
  await waitFor(() => expect(bodies(mock, "/api/content/news/query").at(-1)?.orderBy).toEqual({ title: "asc" }))
  await user.click(screen.getByRole("button", { name: "Title" }))
  await waitFor(() => expect(router.history.location.search).toContain("sort=-title"))
  await user.click(screen.getByRole("button", { name: "Updated" }))
  await waitFor(() => expect(router.history.location.search).toBe("?sort=updatedAt"))
  await user.click(screen.getByRole("button", { name: "Updated" }))
  await waitFor(() => expect(router.history.location.search).toBe(""))
})

it("does not offer sorting by title when the collection has no title field", async () => {
  mockFetch({
    ...signedIn,
    "GET /api/schema": { data: { collections: { news: { fields: { n: { type: "number" } } } } } },
    "POST /api/content/news/query": { data: [] },
    "POST /api/content/news/query/count": { data: 0 },
  })
  await open()
  await screen.findByText("No entries yet")
  expect(screen.queryByRole("button", { name: "Title" })).toBeNull()
})

it("opens the editor from a row", async () => {
  serve(two, 2)
  const { router } = await open()
  await userEvent.setup().click(await screen.findByText("Office opens"))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/news/b2"))
})

it("pages 25 at a time and says where it is", async () => {
  const page = (n: number) => Array.from({ length: n === 1 ? 25 : 23 }, (_, i) => entry(`p${n}-${i}`, `Entry ${n}-${i}`))
  const mock = serve((body) => page((body.offset ?? 0) / 25 + 1), 48)
  const { router } = await open()
  const user = userEvent.setup()
  expect(await screen.findByText("1 to 25 of 48")).toBeInTheDocument()
  expect(bodies(mock, "/api/content/news/query")[0]).toMatchObject({ limit: 25, offset: 0 })
  expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled()
  await user.click(screen.getByRole("button", { name: "Next page" }))
  expect(await screen.findByText("26 to 48 of 48")).toBeInTheDocument()
  await waitFor(() => expect(router.history.location.search).toBe("?page=2"))
  expect(bodies(mock, "/api/content/news/query").at(-1)).toMatchObject({ offset: 25 })
})
