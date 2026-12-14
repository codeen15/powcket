import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import type { ReleaseRef, ReleaseSummary } from "../src/api/releases.ts"
import { formatScheduled } from "../src/releases/time.ts"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler } from "./fetch.ts"
import { release } from "./release-data.ts"

afterEach(() => vi.unstubAllGlobals())

const schema = {
  collections: { pages: { fields: { title: { type: "text" } } } },
  singletons: { siteSettings: { fields: { siteName: { type: "text" } } } },
}
const AT = "2030-03-16T01:00:00.000Z"
const when = formatScheduled(AT)
const spring = release({ id: "r1", name: "Spring launch", status: "scheduled", publishAt: AT })
const footer = release({ id: "r2", name: "Footer rewrite" })
const done = release({ id: "r3", name: "Old news", status: "published" })

const refTo = (to: ReleaseSummary, change: Partial<ReleaseRef> = {}): ReleaseRef => ({
  entryId: "p1",
  action: "publish",
  release: { id: to.id, name: to.name, status: to.status, publishAt: to.publishAt },
  ...change,
})

/** A page and the release it is in, which the calls change as the server would. */
async function open(url: string, { live = false, ref = null as ReleaseRef | null, handlers = {} as Record<string, Handler> } = {}) {
  const now = {
    ref,
    entry: {
      id: "p1", title: "Home", version: 3, publishedVersion: live ? 2 : null, updatedBy: null,
      createdAt: "2026-12-02T09:00:00.000Z", updatedAt: "2026-12-10T08:40:00.000Z", publishedAt: live ? "2026-12-09T00:00:00.000Z" : null,
    },
  }
  const singleton = { ...now.entry, id: "singleton", title: undefined, siteName: "Site" }
  const refs = () => ({ data: now.ref ? [now.ref, refTo(footer, { entryId: "another" })] : [] })
  const releases = [spring, footer, done]
  const mock = mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": { data: schema },
    "POST /api/content/pages/query": () => ({ data: now.entry ? [now.entry] : [] }),
    "POST /api/content/pages/query/count": { data: 1 },
    "GET /api/singletons/siteSettings": { data: singleton },
    "GET /api/releases": () => ({ data: releases }),
    "GET /api/releases/entries/pages": refs,
    "GET /api/releases/entries/siteSettings": refs,
    "POST /api/releases": ({ body }) => {
      const made = release({ id: "r9", name: body.name })
      releases.push(made)
      return { status: 201, data: made }
    },
    ...Object.fromEntries(
      ["r1", "r2", "r9"].flatMap((id) => [
        [
          `PUT /api/releases/${id}/items`,
          ({ body }: { body: any }) => {
            const to = releases.find((each) => each.id === id)!
            now.ref = refTo(to, { entryId: body.id ?? null, action: body.action })
            return { data: to }
          },
        ],
        [`DELETE /api/releases/${id}/items/pages/p1`, () => ((now.ref = null), { data: spring })],
      ]),
    ),
    "PATCH /api/content/pages/p1": ({ body }) => {
      now.entry = { ...now.entry, title: body.title, version: now.entry.version + 1 }
      return { data: now.entry }
    },
    "POST /api/content/pages/p1/publish": () => {
      now.ref = null
      now.entry = { ...now.entry, publishedVersion: 3, publishedAt: "2026-12-13T10:00:00.000Z" }
      return { data: now.entry }
    },
    "POST /api/content/pages/p1/unpublish": () => {
      now.ref = null
      now.entry = { ...now.entry, publishedVersion: null, publishedAt: null }
      return { data: now.entry }
    },
    "DELETE /api/content/pages/p1": { data: null },
    ...handlers,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  const sent = (key: string) =>
    mock.mock.calls.filter(([to, init]) => `${init?.method ?? "GET"} ${String(to)}` === key).map(([, init]) => JSON.parse(String(init?.body)))
  return { router, sent, now, user: userEvent.setup() }
}

const details = async () => within(await screen.findByRole("complementary", { name: "Details" }))
const dialog = () => within(screen.getByRole("dialog"))
const banner = () => screen.findByRole("region", { name: "Release" })

it("an entry in a scheduled release shows the banner with its time", async () => {
  await open("/admin/c/pages/p1", { ref: refTo(spring) })
  expect(await banner()).toHaveTextContent(`In Spring launch, scheduled for ${when}. Your edits go live with it.`)
  expect(screen.getByRole("link", { name: "Open release" })).toHaveAttribute("href", "/admin/releases/r1")
  expect(screen.queryByRole("button", { name: "Add to release…" })).toBeNull()
})

it("says when there is no schedule, and when the release takes the entry down", async () => {
  await open("/admin/c/pages/p1", { ref: refTo(footer) })
  expect(await banner()).toHaveTextContent("In Footer rewrite. Your edits go live when it's published.")
})

it("says that a release will unpublish the entry", async () => {
  await open("/admin/c/pages/p1", { live: true, ref: refTo(spring, { action: "unpublish" }) })
  expect(await banner()).toHaveTextContent(`Spring launch will unpublish this entry on ${when}.`)
})

it("Add to release puts the entry in the chosen release, and the banner appears", async () => {
  const { user, sent } = await open("/admin/c/pages/p1")
  await user.click((await details()).getByRole("button", { name: "Add to release…" }))
  const choice = dialog().getByRole("combobox", { name: "Release" })
  expect(within(choice).getAllByRole("option").map((option) => option.textContent)).toEqual([`Spring launch (${when})`, "Footer rewrite", "New release…"])
  await user.selectOptions(choice, "Footer rewrite")
  await user.click(dialog().getByRole("button", { name: "Add" }))
  expect(await banner()).toHaveTextContent("In Footer rewrite.")
  expect(sent("PUT /api/releases/r2/items")).toEqual([{ type: "pages", id: "p1", action: "publish" }])
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("Add to release can make a new release", async () => {
  const { user, sent } = await open("/admin/c/pages/p1")
  await user.click((await details()).getByRole("button", { name: "Add to release…" }))
  await user.selectOptions(dialog().getByRole("combobox", { name: "Release" }), "New release…")
  await user.type(dialog().getByRole("textbox", { name: "Name" }), "Autumn")
  await user.click(dialog().getByRole("button", { name: "Add" }))
  expect(await banner()).toHaveTextContent("In Autumn.")
  expect(sent("POST /api/releases")).toEqual([{ name: "Autumn" }])
  expect(sent("PUT /api/releases/r9/items")).toEqual([{ type: "pages", id: "p1", action: "publish" }])
})

it("shows why an entry couldn't be added", async () => {
  const { user } = await open("/admin/c/pages/p1", {
    handlers: { "PUT /api/releases/r1/items": { status: 409, error: { code: "conflict", message: "This release is already published" } } },
  })
  await user.click((await details()).getByRole("button", { name: "Add to release…" }))
  await user.click(dialog().getByRole("button", { name: "Add" }))
  expect(await dialog().findByRole("alert")).toHaveTextContent("This release is already published")
})

it("sends what is waiting to be saved before adding the entry", async () => {
  const order: string[] = []
  const { user } = await open("/admin/c/pages/p1", {
    handlers: {
      "PATCH /api/content/pages/p1": ({ body }) => {
        order.push("save")
        return { data: { id: "p1", title: body.title, version: 4, publishedVersion: null, updatedBy: null, createdAt: AT, updatedAt: AT, publishedAt: null } }
      },
      "PUT /api/releases/r1/items": () => {
        order.push("add")
        return { data: spring }
      },
    },
  })
  await user.type(await screen.findByRole("textbox", { name: "Title" }), "!")
  await user.click((await details()).getByRole("button", { name: "Add to release…" }))
  await user.click(dialog().getByRole("button", { name: "Add" }))
  await waitFor(() => expect(order).toEqual(["save", "add"]))
})

it("Unpublish is only offered for a live entry", async () => {
  const { user, sent } = await open("/admin/c/pages/p1", { live: true })
  await user.click((await details()).getByRole("button", { name: "Add to release…" }))
  await user.selectOptions(dialog().getByRole("combobox", { name: "Change" }), "Unpublish it")
  await user.click(dialog().getByRole("button", { name: "Add" }))
  await waitFor(() => expect(sent("PUT /api/releases/r1/items")).toEqual([{ type: "pages", id: "p1", action: "unpublish" }]))
})

it("doesn't ask what to do with an entry that isn't live", async () => {
  const { user } = await open("/admin/c/pages/p1")
  await user.click((await details()).getByRole("button", { name: "Add to release…" }))
  expect(dialog().queryByRole("combobox", { name: "Change" })).toBeNull()
})

it("Publish in a release asks first, and says which release it leaves", async () => {
  const { user, sent } = await open("/admin/c/pages/p1", { ref: refTo(spring) })
  await banner()
  await user.click((await details()).getByRole("button", { name: "Publish now, outside Spring launch" }))
  expect(dialog().getByRole("heading", { name: "Publish this entry now?" })).toBeInTheDocument()
  expect(dialog().getByText("It leaves Spring launch, and visitors see it at once.")).toBeInTheDocument()
  expect(sent("POST /api/content/pages/p1/publish")).toHaveLength(0)
  await user.click(dialog().getByRole("button", { name: "Publish" }))
  await waitFor(() => expect(screen.queryByRole("region", { name: "Release" })).toBeNull())
  expect(sent("POST /api/content/pages/p1/publish")).toHaveLength(1)
  expect((await details()).getByRole("button", { name: "Add to release…" })).toBeInTheDocument()
})

it("Unpublish and Delete in a release say which release the entry leaves", async () => {
  const { user, sent } = await open("/admin/c/pages/p1", { live: true, ref: refTo(spring) })
  await banner()
  await user.click((await details()).getByRole("button", { name: "Delete entry" }))
  expect(dialog().getByText("It also leaves Spring launch.")).toBeInTheDocument()
  await user.click(dialog().getByRole("button", { name: "Cancel" }))
  await user.click((await details()).getByRole("button", { name: "Unpublish" }))
  expect(dialog().getByRole("heading", { name: "Unpublish this entry now?" })).toBeInTheDocument()
  expect(dialog().getByText("It leaves Spring launch.")).toBeInTheDocument()
  await user.click(dialog().getByRole("button", { name: "Unpublish" }))
  await waitFor(() => expect(sent("POST /api/content/pages/p1/unpublish")).toHaveLength(1))
  await waitFor(() => expect(screen.queryByRole("region", { name: "Release" })).toBeNull())
})

it("Remove from release takes the banner away", async () => {
  const { user } = await open("/admin/c/pages/p1", { ref: refTo(spring) })
  await banner()
  await user.click(screen.getByRole("button", { name: "Remove from release" }))
  await waitFor(() => expect(screen.queryByRole("region", { name: "Release" })).toBeNull())
})

it("a singleton in a release shows the banner too", async () => {
  await open("/admin/s/siteSettings", { ref: refTo(footer, { entryId: null }) })
  expect(await banner()).toHaveTextContent("In Footer rewrite.")
})

it("a new entry can't be added before it is saved", async () => {
  await open("/admin/c/pages/new")
  expect((await details()).getByRole("button", { name: "Add to release…" })).toBeDisabled()
})

it("shows the entry as published once its release has gone out, and keeps what is typed", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    const { now } = await open("/admin/c/pages/p1", { ref: refTo(spring) })
    await banner()
    expect((await details()).getByRole("heading", { name: "Draft" })).toBeInTheDocument()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.type(screen.getByRole("textbox", { name: "Title" }), "!")
    await waitFor(() => expect(screen.getByTestId("save-state")).toHaveTextContent("Saved"))
    // The scheduler publishes it, and nobody touches this page.
    now.ref = null
    now.entry = { ...now.entry, publishedVersion: 3, publishedAt: "2026-12-13T10:00:00.000Z" }
    await act(() => vi.advanceTimersByTimeAsync(16_000))
    await waitFor(async () => expect((await details()).getByRole("heading", { name: "Changed" })).toBeInTheDocument())
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Home!")
  } finally {
    vi.useRealTimers()
  }
})
