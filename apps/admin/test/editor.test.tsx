import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { onUnauthorized, readAnswer } from "../src/api/client.ts"
import { createAppRouter, watchSession } from "../src/router.ts"
import { mediaItem, mockFetch, owner, type Handler } from "./fetch.ts"

const sendFile = vi.hoisted(() => vi.fn())
vi.mock("../src/api/files.ts", async (original) => ({ ...(await original<object>()), sendFile }))

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
})

afterEach(() => {
  onUnauthorized(null)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const fullSchema = {
  collections: {
    pages: {
      icon: "browsers",
      fields: {
        title: { type: "text", required: true },
        slug: { type: "slug", from: "title" },
        summary: { type: "text", required: true },
      },
    },
  },
  singletons: { siteSettings: { fields: { siteName: { type: "text" } } } },
}

type Row = Record<string, unknown> & { id: string; version: number; publishedVersion: number | null }

const page = (extra: Record<string, unknown> = {}): Row => ({
  id: "p1",
  title: "Home",
  slug: "home",
  summary: "Welcome",
  version: 3,
  publishedVersion: null,
  updatedBy: { kind: "user", name: "Aisyah" },
  createdAt: "2026-12-02T09:00:00.000Z",
  updatedAt: "2026-12-10T08:40:00.000Z",
  publishedAt: null,
  ...extra,
})

type Options = {
  entry?: Row | null
  singleton?: Row | null
  schema?: () => unknown
  handlers?: Record<string, Handler>
}

/** A small stand-in for the server: one page, one singleton, saves that bump the version. */
function serve({ entry = page(), singleton = null, schema = () => fullSchema, handlers = {} }: Options = {}) {
  const db: { entry: Row | null; singleton: Row | null } = { entry, singleton }
  const saved = (row: Row | null, values: Record<string, unknown>, id: string): Row => ({
    ...(row ?? { id, publishedVersion: null, createdAt: "2026-12-13T09:00:00.000Z", publishedAt: null }),
    ...values,
    id,
    version: (row?.version ?? 0) + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: { kind: "user", name: "Ada" },
  })
  const mock = mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": () => ({ data: schema() }),
    "POST /api/content/pages/query": () => ({ data: db.entry ? [db.entry] : [] }),
    "POST /api/content/pages/query/count": () => ({ data: db.entry ? 1 : 0 }),
    "POST /api/content/pages": ({ body }) => {
      db.entry = saved(null, body, "new1")
      return { data: db.entry }
    },
    "PATCH /api/content/pages/p1": ({ body }) => {
      const { version: _version, ...values } = body
      db.entry = saved(db.entry, values, "p1")
      return { data: db.entry }
    },
    "PATCH /api/content/pages/new1": ({ body }) => {
      const { version: _version, ...values } = body
      db.entry = saved(db.entry, values, "new1")
      return { data: db.entry }
    },
    "POST /api/content/pages/p1/publish": () => {
      db.entry = { ...db.entry!, publishedVersion: db.entry!.version, publishedAt: "2026-12-13T10:00:00.000Z" }
      const { publishedVersion: _p, updatedBy: _u, ...published } = db.entry
      return { data: published }
    },
    "POST /api/content/pages/p1/unpublish": () => {
      db.entry = { ...db.entry!, publishedVersion: null, publishedAt: null }
      return { data: db.entry }
    },
    "DELETE /api/content/pages/p1": () => {
      db.entry = null
      return { data: null }
    },
    "GET /api/singletons/siteSettings": () => ({ data: db.singleton }),
    "PATCH /api/singletons/siteSettings": ({ body }) => {
      const { version: _version, ...values } = body
      db.singleton = saved(db.singleton, values, "singleton")
      return { data: db.singleton }
    },
    ...handlers,
  })
  return { mock, db }
}

const calls = (mock: ReturnType<typeof mockFetch>, method: string, path?: string) =>
  mock.mock.calls
    .filter(([url, init]) => (init?.method ?? "GET") === method && (path === undefined || String(url).split("?")[0] === path))
    .map(([url, init]) => ({ url: String(url), init: init as RequestInit, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined }))

const sent = (mock: ReturnType<typeof mockFetch>) =>
  mock.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url).split("?")[0]}`).filter((key) => !key.startsWith("GET /api/auth") && !key.startsWith("GET /api/schema"))

async function open(url: string, initialEntries: string[] = [url]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries, initialIndex: initialEntries.length - 1 }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { router, queryClient }
}

const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const title = () => screen.findByRole("textbox", { name: "Title" })
const details = () => within(screen.getByRole("complementary", { name: "Details" }))
const saveState = () => screen.getByTestId("save-state")

it("creates a new entry only on the first change, then moves to its address without a new history entry", async () => {
  const { mock } = serve({ entry: null })
  const { router } = await open("/admin/c/pages/new", ["/admin/c/pages", "/admin/c/pages/new"])
  const user = setup()
  const input = await title()
  await tick(2000)
  expect(calls(mock, "POST", "/api/content/pages")).toHaveLength(0)
  expect(calls(mock, "PATCH")).toHaveLength(0)

  await user.type(input, "Hi")
  await tick(800)
  await waitFor(() => expect(calls(mock, "POST", "/api/content/pages")).toHaveLength(1))
  expect(calls(mock, "POST", "/api/content/pages")[0]?.body).toMatchObject({ title: "Hi", slug: "hi" })
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/pages/new1"))
  expect(router.history.length).toBe(2)
  // The same editor stays: the input is the one the person was typing in, and it keeps its text.
  expect(screen.getByRole("textbox", { name: "Title" })).toBe(input)
  expect(input).toHaveValue("Hi")

  await user.type(input, "!")
  await tick(800)
  await waitFor(() => expect(calls(mock, "PATCH", "/api/content/pages/new1")).toHaveLength(1))
  expect(calls(mock, "PATCH", "/api/content/pages/new1")[0]?.body).toMatchObject({ title: "Hi!", version: 1 })
})

it("reads Saving…, Saved and Not saved, with the error and a Retry key", async () => {
  let fail = true
  const { mock } = serve({
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) =>
        fail ? { status: 500, error: { code: "internal", message: "The database is busy" } } : { data: page({ ...body, version: 4 }) },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  expect(saveState()).toHaveTextContent("Saving…")
  await tick(800)
  await waitFor(() => expect(saveState()).toHaveTextContent("Not saved"))
  expect(screen.queryByText("The database is busy")).toBeNull()
  await user.click(within(saveState()).getByRole("button", { name: "Not saved" }))
  expect(screen.getByText("The database is busy")).toBeInTheDocument()

  fail = false
  await user.click(within(saveState()).getByRole("button", { name: "Retry" }))
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
  expect(saveState()).not.toHaveTextContent("Not saved")
  expect(calls(mock, "PATCH")).toHaveLength(2)
  expect(saveState()).toHaveAttribute("aria-live", "polite")
})

it("publishes with the saved version after sending pending changes", async () => {
  const { mock } = serve()
  await open("/admin/c/pages/p1")
  const user = setup()
  const input = await title()
  expect(details().getByRole("heading", { name: "Draft" })).toBeInTheDocument()
  expect(details().getByText("Not published yet. Only people who can log in see it.")).toBeInTheDocument()
  await user.type(input, "!")
  await user.click(screen.getAllByRole("button", { name: "Publish" })[0]!)
  await waitFor(() => expect(details().getByRole("heading", { name: "Published" })).toBeInTheDocument())
  expect(sent(mock).filter((key) => key !== "POST /api/content/pages/query" && !key.startsWith("GET /api/releases"))).toEqual([
    "PATCH /api/content/pages/p1",
    "POST /api/content/pages/p1/publish",
  ])
  expect(calls(mock, "PATCH")[0]?.body).toEqual({ title: "Home!", version: 3 })
  expect(calls(mock, "POST", "/api/content/pages/p1/publish")[0]?.body).toEqual({ version: 4 })
  expect(details().getByText("Visitors see this version.")).toBeInTheDocument()
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Home!")
})

it("labels the button Publish changes for a published entry, and says which version visitors see", async () => {
  serve({ entry: page({ version: 9, publishedVersion: 7, publishedAt: "2026-12-10T08:40:00.000Z" }) })
  await open("/admin/c/pages/p1")
  await title()
  expect(screen.getAllByRole("button", { name: "Publish changes" }).length).toBeGreaterThan(0)
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull()
  expect(details().getByRole("heading", { name: "Changed" })).toBeInTheDocument()
  expect(details().getByText(/^Visitors see the version from (10 Dec|Dec 10)\. Your changes stay in the draft until you publish\.$/)).toBeInTheDocument()
  expect(details().getByRole("button", { name: "Unpublish" })).toBeInTheDocument()
  expect(details().getByText("9")).toBeInTheDocument()
})

it("unpublishes without a version check", async () => {
  const { mock } = serve({ entry: page({ publishedVersion: 3, publishedAt: "2026-12-10T08:40:00.000Z" }) })
  await open("/admin/c/pages/p1")
  const user = setup()
  await title()
  await user.click(details().getByRole("button", { name: "Unpublish" }))
  await waitFor(() => expect(details().getByRole("heading", { name: "Draft" })).toBeInTheDocument())
  expect(calls(mock, "POST", "/api/content/pages/p1/unpublish")[0]?.body).toEqual({})
})

it("shows the server's issues next to each field, with a summary that goes to the first one", async () => {
  serve({
    entry: page({ title: "", summary: "" }),
    handlers: {
      "POST /api/content/pages/p1/publish": {
        status: 422,
        error: {
          code: "invalid",
          message: "missing",
          issues: [
            { path: "title", message: "is required" },
            { path: "summary", message: "is required" },
          ],
        },
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  const input = await title()
  await user.click(screen.getAllByRole("button", { name: "Publish" })[0]!)
  const summary = await screen.findByRole("button", { name: "2 fields need a value before publishing" })
  expect(input).toHaveAccessibleDescription(/before publishing/)
  expect(screen.getByRole("textbox", { name: "Summary" })).toHaveAccessibleDescription(/before publishing/)
  expect(input).toHaveAttribute("aria-invalid", "true")
  await user.click(summary)
  expect(input).toHaveFocus()
})

it.each([
  [{ kind: "user", name: "Aisyah" }, "Aisyah saved this entry while you were editing. Reload to see their version, or overwrite it with yours."],
  [{ kind: "token", name: "Website build" }, "The token Website build saved this entry while you were editing. Reload to see their version, or overwrite it with yours."],
  [null, "Someone saved this entry while you were editing. Reload to see their version, or overwrite it with yours."],
  [{ kind: "user", name: "Ada" }, "You saved this entry in another tab. Reload to see that version, or overwrite it with this one."],
])("names who saved a newer version: %o", async (updatedBy, words) => {
  const { mock } = serve({
    handlers: { "PATCH /api/content/pages/p1": { status: 409, error: { code: "stale", message: "stale", issues: [], version: 5, updatedBy } } },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  const banner = await screen.findByRole("alert")
  expect(banner).toHaveTextContent(words)
  // Saving stops until the person chooses.
  await user.type(screen.getByRole("textbox", { name: "Title" }), "?")
  await tick(3000)
  expect(calls(mock, "PATCH")).toHaveLength(1)
})

it("asks before reloading, then shows the newer version", async () => {
  const { db } = serve({
    handlers: {
      "PATCH /api/content/pages/p1": () => {
        db.entry = page({ title: "Their title", version: 5 })
        return { status: 409, error: { code: "stale", message: "stale", issues: [], version: 5, updatedBy: { kind: "user", name: "Aisyah" } } }
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  await user.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Reload" }))
  const dialog = screen.getByRole("dialog", { name: "Discard your unsaved changes?" })
  await user.click(within(dialog).getByRole("button", { name: "Reload" }))
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Their title"))
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("overwrites over the newer version and shows what was kept", async () => {
  let stale = true
  const { mock, db } = serve({
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) => {
        if (stale) {
          stale = false
          db.entry = page({ summary: "Their summary", version: 5 })
          return { status: 409, error: { code: "stale", message: "stale", issues: [], version: 5, updatedBy: { kind: "user", name: "Aisyah" } } }
        }
        const { version: _v, ...values } = body
        db.entry = { ...db.entry!, ...values, version: 6 }
        return { data: db.entry }
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  await user.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Overwrite" }))
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Summary" })).toHaveValue("Their summary"))
  expect(calls(mock, "PATCH")[1]?.body).toEqual({ title: "Home!", version: 5 })
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Home!")
  expect(screen.queryByRole("alert")).toBeNull()
})

it.each([
  [{ kind: "user", name: "Aisyah" }, "Aisyah saved this entry after your last save. Reload to see their version before publishing."],
  [{ kind: "token", name: "Website build" }, "The token Website build saved this entry after your last save. Reload to see their version before publishing."],
  [null, "Someone saved this entry after your last save. Reload to see their version before publishing."],
  [{ kind: "user", name: "Ada" }, "You saved this entry in another tab after your last save here. Reload to see that version before publishing."],
])("says who saved a newer version when a publish finds it, and offers only Reload: %o", async (updatedBy, words) => {
  serve({
    handlers: {
      "POST /api/content/pages/p1/publish": { status: 409, error: { code: "stale", message: "stale", issues: [], version: 4, updatedBy } },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await title()
  await user.click(screen.getAllByRole("button", { name: "Publish" })[0]!)
  const banner = await screen.findByRole("alert")
  expect(banner).toHaveTextContent(words)
  expect(within(banner).getAllByRole("button").map((button) => button.textContent)).toEqual(["Reload"])
})

it("after a publish finds a newer version, Reload shows it without asking when nothing is unsaved, and does not publish", async () => {
  const { mock, db } = serve({
    handlers: {
      "POST /api/content/pages/p1/publish": () => {
        // Someone else changed the title (which this person saved earlier) and the summary.
        db.entry = { ...db.entry!, title: "Their title", summary: "Their summary", version: 5 }
        return { status: 409, error: { code: "stale", message: "stale", issues: [], version: 5, updatedBy: { kind: "user", name: "Aisyah" } } }
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
  await user.click(screen.getAllByRole("button", { name: "Publish" })[0]!)
  await user.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Reload" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Their title"))
  expect(screen.getByRole("textbox", { name: "Summary" })).toHaveValue("Their summary")
  expect(calls(mock, "PATCH")).toHaveLength(1) // Only the earlier save: nothing carries the old title over theirs
  expect(calls(mock, "POST", "/api/content/pages/p1/publish")).toHaveLength(1) // And it is not published blind
  expect(screen.queryByRole("alert")).toBeNull()
  expect(details().getByText("5")).toBeInTheDocument()
})

it("after a publish finds a newer version, Reload asks first when something was typed since", async () => {
  serve({
    handlers: {
      "POST /api/content/pages/p1/publish": { status: 409, error: { code: "stale", message: "stale", issues: [], version: 4, updatedBy: null } },
      "PATCH /api/content/pages/p1": { status: 409, error: { code: "stale", message: "stale", issues: [], version: 4, updatedBy: null } },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await title()
  await user.click(screen.getAllByRole("button", { name: "Publish" })[0]!)
  await screen.findByRole("alert")
  await user.type(screen.getByRole("textbox", { name: "Summary" }), "?")
  await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Reload" }))
  expect(screen.getByRole("dialog", { name: "Discard your unsaved changes?" })).toBeInTheDocument()
})

it("overwrites a stale save with only the fields changed since the last successful save", async () => {
  let saves = 0
  const { mock, db } = serve({
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) => {
        const { version: _v, ...values } = body
        if (++saves === 2) {
          db.entry = { ...db.entry!, title: "Their title", version: 5 }
          return { status: 409, error: { code: "stale", message: "stale", issues: [], version: 5, updatedBy: { kind: "user", name: "Aisyah" } } }
        }
        db.entry = { ...db.entry!, ...values, version: db.entry!.version + 1 }
        return { data: db.entry }
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
  await user.type(screen.getByRole("textbox", { name: "Summary" }), "?")
  await tick(800)
  await user.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Overwrite" }))
  await waitFor(() => expect(calls(mock, "PATCH")).toHaveLength(3))
  expect(calls(mock, "PATCH")[2]?.body).toEqual({ summary: "Welcome?", version: 5 })
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Their title"))
  expect(screen.getByRole("textbox", { name: "Summary" })).toHaveValue("Welcome?")
})

it("holds the form while it loads the entry again, so nothing typed is replaced", async () => {
  let release: () => void = () => {}
  let held = false
  const { db } = serve({
    handlers: {
      "PATCH /api/content/pages/p1": () => {
        db.entry = page({ title: "Their title", version: 5 })
        return { status: 409, error: { code: "stale", message: "stale", issues: [], version: 5, updatedBy: { kind: "user", name: "Aisyah" } } }
      },
    },
  })
  const original = globalThis.fetch
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (held && String(input) === "/api/content/pages/query") await new Promise<void>((resolve) => (release = resolve))
      return original(input, init)
    }),
  )
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  await user.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Reload" }))
  held = true
  await user.click(within(screen.getByRole("dialog", { name: "Discard your unsaved changes?" })).getByRole("button", { name: "Reload" }))
  await waitFor(() => expect(saveState()).toHaveTextContent("Loading…"))
  expect(screen.getByRole("textbox", { name: "Title" }).closest("[inert]")).not.toBeNull()
  release()
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Their title"))
  expect(screen.getByRole("textbox", { name: "Title" }).closest("[inert]")).toBeNull()
  expect(saveState()).not.toHaveTextContent("Loading…")
})

it("names the person who published as the last to save", async () => {
  serve()
  await open("/admin/c/pages/p1")
  const user = setup()
  await title()
  expect(details().getByText("by Aisyah")).toBeInTheDocument()
  await user.click(screen.getAllByRole("button", { name: "Publish" })[0]!)
  await waitFor(() => expect(details().getByRole("heading", { name: "Published" })).toBeInTheDocument())
  expect(details().getByText("by you")).toBeInTheDocument()
})

it("asks before deleting, then goes back to the list", async () => {
  const { mock } = serve()
  const { router } = await open("/admin/c/pages/p1")
  const user = setup()
  await title()
  await user.click(details().getByRole("button", { name: "Delete entry" }))
  const dialog = screen.getByRole("dialog", { name: "Delete Home? This can't be undone." })
  await user.click(within(dialog).getByRole("button", { name: "Delete" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/pages"))
  expect(calls(mock, "DELETE")).toHaveLength(1)
  expect(await screen.findByText("No entries yet")).toBeInTheDocument()
})

it("edits a singleton without Delete, and saves it first from version 0", async () => {
  const { mock } = serve({ singleton: null })
  await open("/admin/s/siteSettings")
  const user = setup()
  const input = await screen.findByRole("textbox", { name: "Site name" })
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Site settings")
  expect(screen.queryByRole("button", { name: "Delete entry" })).toBeNull()
  await user.type(input, "Acme")
  await tick(800)
  await waitFor(() => expect(calls(mock, "PATCH", "/api/singletons/siteSettings")).toHaveLength(1))
  expect(calls(mock, "PATCH", "/api/singletons/siteSettings")[0]?.body).toEqual({ siteName: "Acme", version: 0 })
  expect(calls(mock, "POST", "/api/content/siteSettings")).toHaveLength(0)
})

it("sends pending changes before leaving for another page", async () => {
  const { mock } = serve()
  const { router } = await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await user.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Pages" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/pages"))
  expect(calls(mock, "PATCH")).toHaveLength(1)
  expect(calls(mock, "PATCH")[0]?.body).toEqual({ title: "Home!", version: 3 })
})

it("asks before leaving when the changes could not be saved", async () => {
  serve({ handlers: { "PATCH /api/content/pages/p1": { status: 400, error: { code: "bad_request", message: "No" } } } })
  const { router } = await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  await waitFor(() => expect(saveState()).toHaveTextContent("Not saved"))
  await user.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Pages" }))
  const dialog = await screen.findByRole("dialog", { name: "Leave without saving?" })
  expect(dialog).toHaveTextContent("Your latest changes couldn't be saved.")
  await user.click(within(dialog).getByRole("button", { name: "Stay" }))
  expect(router.history.location.pathname).toBe("/admin/c/pages/p1")
  await user.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Pages" }))
  await user.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Leave" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/pages"))
})

it("sends pending changes when the tab closes, and prompts only if saving failed", async () => {
  let fail = false
  const { mock } = serve({
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) =>
        fail ? { status: 400, error: { code: "bad_request", message: "No" } } : { data: page({ ...body, version: 4 }) },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  const first = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(first)
  expect(first.defaultPrevented).toBe(false)
  await waitFor(() => expect(calls(mock, "PATCH")).toHaveLength(1))
  expect(calls(mock, "PATCH")[0]?.init.keepalive).toBe(true)
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))

  fail = true
  await user.type(screen.getByRole("textbox", { name: "Title" }), "?")
  await tick(800)
  await waitFor(() => expect(saveState()).toHaveTextContent("Not saved"))
  const second = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(second)
  expect(second.defaultPrevented).toBe(true)
})

it("prompts when what is waiting is too big to send as the tab closes, and sends it the usual way", async () => {
  const { mock } = serve()
  await open("/admin/c/pages/p1")
  const user = setup()
  const big = "x".repeat(70_000)
  const input = await title()
  await user.click(input)
  fireEvent.change(input, { target: { value: big } })
  const event = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  await waitFor(() => expect(calls(mock, "PATCH")).toHaveLength(1))
  expect(calls(mock, "PATCH")[0]?.init.keepalive).not.toBe(true)
  expect(calls(mock, "PATCH")[0]?.body.title).toBe(big)
})

it("asks the person to log in again when the session ends, keeps the changes and saves them after", async () => {
  let loggedIn = false
  const { mock } = serve({
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) =>
        loggedIn ? { data: page({ ...body, version: 4 }) } : { status: 401, error: { code: "unauthorized", message: "Log in first" } },
      "POST /api/auth/login": () => {
        loggedIn = true
        return { data: owner }
      },
    },
  })
  const { router, queryClient } = await open("/admin/c/pages/p1")
  watchSession(router, queryClient)
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  const dialog = await screen.findByRole("dialog", { name: "Your session ended. Log in again to keep editing; your changes are kept." })
  expect(dialog.textContent?.match(/Your session ended/g)).toHaveLength(1)
  expect(router.history.location.pathname).toBe("/admin/c/pages/p1")
  await user.type(within(dialog).getByLabelText("Email"), "ada@example.com")
  await user.type(within(dialog).getByLabelText("Password"), "a long password")
  await user.click(within(dialog).getByRole("button", { name: "Log in" }))
  await waitFor(() => expect(calls(mock, "PATCH")).toHaveLength(2))
  expect(calls(mock, "PATCH")[1]?.body).toEqual({ title: "Home!", version: 3 })
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(router.history.location.pathname).toBe("/admin/c/pages/p1")
})

it("mounts the inputs only once the entry has loaded, so a numbered slug is kept", async () => {
  let answer: (value: unknown) => void = () => {}
  const loaded = new Promise((resolve) => (answer = resolve))
  const { mock } = serve({ entry: page({ title: "Hello", slug: "hello-2" }) })
  const original = globalThis.fetch
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/content/pages/query") await loaded
      return original(input, init)
    }),
  )
  await open("/admin/c/pages/p1")
  expect(screen.queryByRole("textbox", { name: "Slug" })).toBeNull()
  answer(null)
  const slug = await screen.findByRole("textbox", { name: "Slug" })
  await tick(2000)
  expect(slug).toHaveValue("hello-2")
  expect(calls(mock, "PATCH")).toHaveLength(0)
})

it("follows the title in an empty slug of an unpublished entry, but not in a published one", async () => {
  serve({ entry: page({ title: "", slug: null }) })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "Big news")
  expect(screen.getByRole("textbox", { name: "Slug" })).toHaveValue("big-news")
  expect(screen.getByText("Follows title")).toBeInTheDocument()
})

it("does not follow the title once the entry is published", async () => {
  serve({ entry: page({ title: "", slug: null, publishedVersion: 3, publishedAt: "2026-12-10T08:40:00.000Z" }) })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "Big news")
  expect(screen.getByRole("textbox", { name: "Slug" })).toHaveValue("")
  expect(screen.queryByText("Follows title")).toBeNull()
})

it("keeps typing made during a save, and takes a slug the server numbered", async () => {
  let release: () => void = () => {}
  const { mock, db } = serve({
    entry: page({ title: "", slug: null }),
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) => {
        if (body.slug === "hello") return { status: 409, error: { code: "conflict", message: "taken", issues: [{ path: "slug", message: "is taken" }] } }
        const { version: _v, ...values } = body
        db.entry = { ...db.entry!, ...values, version: db.entry!.version + 1 }
        return { data: db.entry }
      },
    },
  })
  // The second answer waits, so typing goes on while it is out.
  const original = globalThis.fetch
  let patches = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH" && ++patches === 2) await new Promise<void>((resolve) => (release = resolve))
      return original(input, init)
    }),
  )
  await open("/admin/c/pages/p1")
  const user = setup()
  const input = await title()
  await user.type(input, "Hello")
  await tick(800)
  await waitFor(() => expect(patches).toBe(2))
  await user.type(input, " world")
  release()
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Slug" })).toHaveValue("hello-world"))
  expect(input).toHaveValue("Hello world")
  expect(calls(mock, "PATCH").map((call) => call.body.slug)).toEqual(["hello", "hello-2"])

  // The newer typing is saved next, as typed.
  await tick(800)
  await waitFor(() => expect(calls(mock, "PATCH")).toHaveLength(3))
  expect(calls(mock, "PATCH")[2]?.body).toMatchObject({ title: "Hello world", slug: "hello-world" })
})

it("takes a slug the server numbered when nothing newer was typed", async () => {
  const { mock, db } = serve({
    entry: page({ title: "", slug: null }),
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) => {
        if (body.slug === "hello") return { status: 409, error: { code: "conflict", message: "taken", issues: [{ path: "slug", message: "is taken" }] } }
        const { version: _v, ...values } = body
        db.entry = { ...db.entry!, ...values, version: db.entry!.version + 1 }
        return { data: db.entry }
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "Hello")
  await tick(800)
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Slug" })).toHaveValue("hello-2"))
  expect(calls(mock, "PATCH").map((call) => call.body.slug)).toEqual(["hello", "hello-2"])
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Hello")
})

it("drops a field the content type no longer has, says so, and stops showing it", async () => {
  let current: unknown = fullSchema
  const { mock } = serve({
    schema: () => current,
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) =>
        "summary" in body
          ? { status: 422, error: { code: "invalid", message: "unknown", issues: [{ path: "summary", message: 'there is no field named "summary"' }] } }
          : { data: page({ ...body, summary: undefined, version: 4 }) },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await user.type(screen.getByRole("textbox", { name: "Summary" }), "?")
  const { summary: _summary, ...fields } = fullSchema.collections.pages.fields
  current = { ...fullSchema, collections: { pages: { ...fullSchema.collections.pages, fields } } }
  await tick(800)
  expect(await screen.findByText("These fields were removed from the content type and weren't saved: Summary")).toBeInTheDocument()
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
  expect(calls(mock, "PATCH").at(-1)?.body).toEqual({ title: "Home!", version: 3 })
  expect(screen.queryByRole("textbox", { name: "Summary" })).toBeNull()
})

it("drops a field a block type no longer has, says so, and keeps saving the blocks", async () => {
  const withSubtitle = {
    collections: { pages: { fields: { title: { type: "text", required: true }, body: { type: "blocks", allow: ["hero"] } } } },
    blocks: { hero: { fields: { heading: { type: "text" }, subtitle: { type: "text" } } } },
  }
  let current: unknown = withSubtitle
  const { mock, db } = serve({
    schema: () => current,
    entry: page({ slug: undefined, summary: undefined, body: [{ id: "b1", type: "hero", heading: "Hi", subtitle: "Old" }] }),
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) => {
        const at = (body.body ?? []).findIndex((item: Record<string, unknown>) => "subtitle" in item)
        if (at !== -1)
          return { status: 422, error: { code: "invalid", message: "unknown", issues: [{ path: `body.${at}.subtitle`, message: 'there is no field named "subtitle"' }] } }
        const { version: _v, ...values } = body
        db.entry = { ...db.entry!, ...values, version: db.entry!.version + 1 }
        return { data: db.entry }
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await title()
  await screen.findByRole("button", { name: "Add block" })
  await user.type(screen.getByRole("textbox", { name: "Heading" }), "!")
  // `powcket dev` reloads with subtitle removed from hero while the change waits.
  current = { ...withSubtitle, blocks: { hero: { fields: { heading: { type: "text" } } } } }
  await tick(800)
  expect(await screen.findByText("These fields were removed from the content type and weren't saved: Hero: Subtitle")).toBeInTheDocument()
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
  expect(calls(mock, "PATCH").map((call) => call.body)).toEqual([
    { body: [{ id: "b1", type: "hero", heading: "Hi!", subtitle: "Old" }], version: 3 },
    { body: [{ id: "b1", type: "hero", heading: "Hi!" }], version: 3 },
  ])

  // Later changes are sent without it too, and nothing is refused again.
  await user.type(screen.getByRole("textbox", { name: "Heading" }), "?")
  await tick(800)
  await waitFor(() => expect(calls(mock, "PATCH")).toHaveLength(3))
  expect(calls(mock, "PATCH")[2]?.body).toEqual({ body: [{ id: "b1", type: "hero", heading: "Hi!?" }], version: 4 })
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
})

it("saves what is waiting before logging out", async () => {
  let loggedOut = false
  const { mock } = serve({
    handlers: {
      "GET /api/auth": () => ({ data: { needsSetup: false, user: loggedOut ? null : owner } }),
      "POST /api/auth/logout": () => {
        loggedOut = true
        return { data: null }
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await user.click(screen.getByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument()
  const order = sent(mock).filter((key) => key === "PATCH /api/content/pages/p1" || key === "POST /api/auth/logout")
  expect(order).toEqual(["PATCH /api/content/pages/p1", "POST /api/auth/logout"])
  expect(calls(mock, "PATCH")[0]?.body).toEqual({ title: "Home!", version: 3 })
})

it("asks before logging out when the changes could not be saved, and stays if the person chooses to", async () => {
  let loggedOut = false
  const { mock } = serve({
    handlers: {
      "PATCH /api/content/pages/p1": { status: 500, error: { code: "internal", message: "The database is busy" } },
      "POST /api/auth/logout": () => {
        loggedOut = true
        return { data: null }
      },
      "GET /api/auth": () => ({ data: { needsSetup: false, user: loggedOut ? null : owner } }),
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await user.type(await title(), "!")
  await tick(800)
  await waitFor(() => expect(saveState()).toHaveTextContent("Not saved"))
  await user.click(screen.getByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  const dialog = await screen.findByRole("dialog", { name: "Log out without saving?" })
  await user.click(within(dialog).getByRole("button", { name: "Stay" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Home!")
  expect(calls(mock, "POST", "/api/auth/logout")).toHaveLength(0)

  // Choosing to log out anyway does.
  if (!screen.queryByRole("button", { name: "Log out" })) await user.click(screen.getByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  await user.click(within(await screen.findByRole("dialog", { name: "Log out without saving?" })).getByRole("button", { name: "Log out" }))
  await waitFor(() => expect(calls(mock, "POST", "/api/auth/logout")).toHaveLength(1))
  // Without asking a second time on the way out.
  expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("names the block and field for an issue inside a block", async () => {
  const blockSchema = {
    collections: {
      pages: { fields: { title: { type: "text", required: true }, body: { type: "blocks", allow: ["hero", "callToAction"] } } },
    },
    blocks: {
      hero: { fields: { heading: { type: "text", required: true } } },
      callToAction: { fields: { label: { type: "text", required: true } } },
    },
  }
  serve({
    schema: () => blockSchema,
    entry: page({ slug: undefined, summary: undefined, body: [{ id: "b1", type: "hero", heading: "Hi" }, { id: "b2", type: "callToAction", label: "" }] }),
    handlers: {
      "POST /api/content/pages/p1/publish": {
        status: 422,
        error: { code: "invalid", message: "missing", issues: [{ path: "body.1.label", message: "is required" }] },
      },
    },
  })
  await open("/admin/c/pages/p1")
  const user = setup()
  await title()
  await screen.findByRole("button", { name: "Add block" })
  await user.click(screen.getAllByRole("button", { name: "Publish" })[0]!)
  await screen.findByRole("button", { name: "1 field needs a value before publishing" })
  expect(screen.getByRole("group", { name: "Body" })).toHaveAccessibleDescription("Block 2 (Call to action), Label: needs a value before publishing.")
})

/** The editor of a page with a cover, with an upload that the test finishes. */
async function openUploading(handlers: Record<string, Handler> = {}) {
  let finish: { resolve(item: unknown): void; reject(error: unknown): void }
  sendFile.mockReset()
  sendFile.mockImplementation(() => new Promise((resolve, reject) => (finish = { resolve, reject })))
  const pages = { ...fullSchema.collections.pages, fields: { ...fullSchema.collections.pages.fields, cover: { type: "media" } } }
  const server = serve({
    schema: () => ({ ...fullSchema, collections: { pages } }),
    handlers: { "GET /api/files/f1": { data: { ...mediaItem(), usage: [] } }, ...handlers },
  })
  const opened = await open("/admin/c/pages/p1")
  watchSession(opened.router, opened.queryClient)
  const user = setup()
  await user.upload(await screen.findByLabelText("Upload a file"), new File(["abc"], "photo.jpg"))
  return { ...server, ...opened, user, finish: () => finish }
}

it("saves typing during an upload, and the file once it is uploaded", async () => {
  const { mock, user, finish } = await openUploading()
  await user.type(await title(), "!")
  await tick(800)
  await waitFor(() => expect(calls(mock, "PATCH")).toHaveLength(1))
  expect(calls(mock, "PATCH")[0]?.body).toEqual({ title: "Home!", version: 3 })
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
  await act(async () => finish().resolve(mediaItem()))
  await tick(800)
  await waitFor(() => expect(calls(mock, "PATCH")).toHaveLength(2))
  expect(calls(mock, "PATCH")[1]?.body).toEqual({ cover: { id: "f1" }, version: 4 })
})

it("warns before leaving, closing the tab or logging out during an upload", async () => {
  const { router, user, finish } = await openUploading()
  const text = "A file isn't uploaded yet. If you leave now, it won't be added to this entry."
  const closing = () => {
    const event = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(closing()).toBe(true)

  await user.click(screen.getByRole("link", { name: "Site settings" }))
  let dialog = within(await screen.findByRole("dialog", { name: "Leave during the upload?" }))
  expect(dialog.getByText(text)).toBeVisible()
  await user.click(dialog.getByRole("button", { name: "Stay" }))
  expect(router.history.location.pathname).toBe("/admin/c/pages/p1")

  await user.click(screen.getByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  dialog = within(await screen.findByRole("dialog", { name: "Log out during the upload?" }))
  await user.click(dialog.getByRole("button", { name: "Stay" }))

  await act(async () => finish().resolve(mediaItem()))
  await tick(800)
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved"))
  expect(closing()).toBe(false)
  await user.click(screen.getByRole("link", { name: "Site settings" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/s/siteSettings"))
})

it("leaves when told to during an upload, and forgets it", async () => {
  const { router, user } = await openUploading()
  await user.click(screen.getByRole("link", { name: "Site settings" }))
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Leave" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/s/siteSettings"))
  await user.click(await screen.findByRole("link", { name: "Pages" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/pages"))
})

it("keeps the typed title and offers Retry when the session ends during an upload", async () => {
  const { mock, router, user, finish } = await openUploading({ "POST /api/auth/login": { data: owner } })
  await user.type(await title(), "!")
  await tick(800)
  await waitFor(() => expect(saveState()).toHaveTextContent("Saved")) // so only the upload is left
  await act(async () => {
    try {
      readAnswer(401, JSON.stringify({ error: { code: "unauthorized", message: "Log in first" } }))
    } catch (failure) {
      finish().reject(failure)
    }
  })
  const dialog = within(await screen.findByRole("dialog", { name: /^Your session ended/ }))
  await user.type(dialog.getByLabelText("Email"), "ada@example.com")
  await user.type(dialog.getByLabelText("Password"), "a long password")
  await user.click(dialog.getByRole("button", { name: "Log in" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(router.history.location.pathname).toBe("/admin/c/pages/p1")
  expect(await title()).toHaveValue("Home!")
  await user.click(screen.getByRole("button", { name: "Retry photo.jpg" }))
  await act(async () => finish().resolve(mediaItem()))
  await tick(800)
  await waitFor(() => expect(calls(mock, "PATCH").at(-1)?.body).toEqual({ cover: { id: "f1" }, version: 4 }))
})
