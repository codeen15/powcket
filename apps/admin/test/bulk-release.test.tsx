import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import type { ReleaseRef } from "../src/api/releases.ts"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler } from "./fetch.ts"
import { release } from "./release-data.ts"

afterEach(() => vi.unstubAllGlobals())

const entry = (id: string, title: string, publishedVersion: number | null = 3) => ({
  id, title, version: 3, publishedVersion, updatedBy: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", publishedAt: null,
})
const spring = release({ id: "r1", name: "Spring launch" })
const footer = release({ id: "r2", name: "Footer rewrite" })
const inFooter: ReleaseRef = { entryId: "b", action: "publish", release: { id: "r2", name: "Footer rewrite", status: "open", publishAt: null } }

/** The list with these entries, all selected. */
async function open(rows: ReturnType<typeof entry>[], refs: ReleaseRef[] = [], handlers: Record<string, Handler> = {}) {
  const mock = mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": { data: { collections: { news: { fields: { title: { type: "text" } } } } } },
    "POST /api/content/news/query": { data: rows },
    "POST /api/content/news/query/count": { data: rows.length },
    "GET /api/releases": { data: [spring, footer] },
    "GET /api/releases/entries/news": { data: refs },
    "PUT /api/releases/r1/items": { data: spring },
    ...Object.fromEntries(rows.flatMap(({ id }) => [[`POST /api/content/news/${id}/publish`, { data: {} }], [`DELETE /api/content/news/${id}`, { data: null }]])),
    ...handlers,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: ["/admin/c/news"] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  const user = userEvent.setup()
  await user.click(await screen.findByRole("checkbox", { name: /all/i }))
  await waitFor(() => expect(mock.mock.calls.some(([url]) => String(url) === "/api/releases/entries/news")).toBe(true))
  const sent = (key: string) =>
    mock.mock.calls.filter(([url, init]) => `${init?.method ?? "GET"} ${String(url)}` === key).map(([, init]) => JSON.parse(String(init?.body)))
  return { user, sent }
}

const dialog = () => within(screen.getByRole("dialog"))

it("adds the selected entries to a release", async () => {
  const { user, sent } = await open([entry("a", "Spring opening"), entry("b", "Menu", null)])
  await user.click(screen.getByRole("button", { name: "Add to release…" }))
  expect(dialog().getByRole("heading", { name: "Add 2 entries to a release" })).toBeInTheDocument()
  expect(dialog().queryByRole("combobox", { name: "Change" })).toBeNull() // one of them isn't live
  await user.click(dialog().getByRole("button", { name: "Add" }))
  expect(await screen.findByText("Added 2 entries to Spring launch.")).toBeInTheDocument()
  expect(sent("PUT /api/releases/r1/items")).toEqual([
    { type: "news", id: "a", action: "publish" },
    { type: "news", id: "b", action: "publish" },
  ])
  expect(screen.queryByText("2 selected")).toBeNull()
})

it("can take live entries down with a release, and names those that failed", async () => {
  const { user, sent } = await open([entry("a", "Spring opening"), entry("b", "Menu")], [], {
    "PUT /api/releases/r1/items": ({ body }) => (body.id === "b" ? { status: 404, error: { code: "not_found", message: "There is no entry" } } : { data: spring }),
  })
  await user.click(screen.getByRole("button", { name: "Add to release…" }))
  await user.selectOptions(dialog().getByRole("combobox", { name: "Change" }), "unpublish")
  await user.click(dialog().getByRole("button", { name: "Add" }))
  expect(await screen.findByText("Added 1 entry to Spring launch.")).toBeInTheDocument()
  expect(screen.getByText("Could not add 1 entry:")).toBeInTheDocument()
  expect(screen.getByText("Menu: There is no entry")).toBeInTheDocument()
  expect(sent("PUT /api/releases/r1/items")[0]).toEqual({ type: "news", id: "a", action: "unpublish" })
})

it("says which entries move from another release", async () => {
  const { user } = await open([entry("a", "Spring opening"), entry("b", "Menu")], [inFooter])
  await user.click(screen.getByRole("button", { name: "Add to release…" }))
  expect(await dialog().findByText("Menu is in Footer rewrite, and moves to Spring launch.")).toBeInTheDocument()
  await user.selectOptions(dialog().getByRole("combobox", { name: "Release" }), "Footer rewrite")
  expect(dialog().queryByText(/moves to/)).toBeNull()
  await user.selectOptions(dialog().getByRole("combobox", { name: "Release" }), "New release…")
  expect(dialog().getByText("Menu is in Footer rewrite, and moves to the new release.")).toBeInTheDocument()
})

it("keeps asking when a new release can't be made", async () => {
  const { user, sent } = await open([entry("a", "Spring opening")], [], {
    "POST /api/releases": { status: 422, error: { code: "invalid", message: "no", issues: [{ path: "name", message: "is already used by another release" }] } },
  })
  await user.click(screen.getByRole("button", { name: "Add to release…" }))
  await user.selectOptions(dialog().getByRole("combobox", { name: "Release" }), "New release…")
  await user.type(dialog().getByRole("textbox", { name: "Name" }), "Footer rewrite")
  await user.click(dialog().getByRole("button", { name: "Add" }))
  expect(await dialog().findByText("is already used by another release")).toBeInTheDocument()
  expect(sent("PUT /api/releases/r1/items")).toEqual([])
})

it("bulk publish names the entries that leave a release", async () => {
  const { user, sent } = await open([entry("a", "Spring opening"), entry("b", "Menu")], [inFooter])
  await user.click(screen.getByRole("button", { name: "Publish" }))
  expect(dialog().getByRole("heading", { name: "Publish 2 entries now?" })).toBeInTheDocument()
  expect(dialog().getByText("Menu leaves Footer rewrite.")).toBeInTheDocument()
  expect(sent("POST /api/content/news/a/publish")).toEqual([])
  await user.click(dialog().getByRole("button", { name: "Publish" }))
  expect(await screen.findByText("Published 2 entries.")).toBeInTheDocument()
})

it("bulk delete names the entries that leave a release", async () => {
  const { user, sent } = await open([entry("a", "Spring opening"), entry("b", "Menu")], [inFooter])
  await user.click(screen.getByRole("button", { name: "Delete" }))
  expect(dialog().getByRole("heading", { name: "Delete 2 entries? This can't be undone." })).toBeInTheDocument()
  expect(dialog().getByText("Menu leaves Footer rewrite.")).toBeInTheDocument()
  await user.click(dialog().getByRole("button", { name: "Delete" }))
  expect(await screen.findByText("Deleted 2 entries.")).toBeInTheDocument()
  expect(sent("DELETE /api/content/news/b")).toHaveLength(1)
})
