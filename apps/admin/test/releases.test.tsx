import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import type { Release } from "../src/api/releases.ts"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler } from "./fetch.ts"
import { release, releaseItem } from "./release-data.ts"

afterEach(() => vi.unstubAllGlobals())

const signedIn = {
  "GET /api/auth": { data: { needsSetup: false, user: { ...owner, role: "editor" } } },
  "GET /api/schema": { data: { collections: { posts: { fields: { title: { type: "text" } } } }, singletons: { siteSettings: { fields: {} } } } },
}

async function open(url: string, handlers: Record<string, Handler>) {
  const mock = mockFetch({ ...signedIn, ...handlers })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { mock, router, user: userEvent.setup() }
}

/** The API for one release, which the test can change. */
function serving(start: Release, more: Record<string, Handler> = {}) {
  const now = { release: start }
  const change = (next: Partial<Release>) => ({ data: (now.release = { ...now.release, ...next }) })
  return {
    change,
    handlers: {
      "GET /api/releases": () => ({ data: [now.release] }),
      "GET /api/releases/r1": () => ({ data: now.release }),
      ...more,
    } as Record<string, Handler>,
  }
}

const problem = { type: "posts", entryId: "b", title: "Menu", message: "is required", path: "price" }

it("lists releases in the order of the server, and shows a failed count in the sidebar", async () => {
  await open("/admin/releases", {
    "GET /api/releases": {
      data: [
        release({ id: "r1", name: "Spring launch", status: "scheduled", publishAt: "2030-03-16T01:00:00.000Z", items: 12 }),
        release({ id: "r2", name: "Footer rewrite", items: 1 }),
        release({ id: "r3", name: "Winter menu", status: "failed", items: 3, problems: [problem, { ...problem, entryId: "c" }, { ...problem, entryId: "c", path: "title" }] }),
        release({ id: "r4", name: "Black Friday", status: "published", publishedAt: "2026-11-28T00:00:00.000Z", publishedBy: { kind: "user", name: "Aina" }, items: 25 }),
      ],
    },
  })
  const table = await screen.findByRole("table")
  const rows = within(table).getAllByRole("row").slice(1).map((row) => row.textContent)
  expect(rows[0]).toMatch(/^Spring launchScheduled.*2030.*12 entries$/)
  expect(rows[1]).toBe("Footer rewriteOpen1 entry")
  expect(rows[2]).toBe("Winter menuFailed2 entries need a value3 entries")
  expect(rows[3]).toMatch(/^Black FridayPublished.*by Aina25 entries$/)
  expect(within(table).getByRole("link", { name: "Footer rewrite" })).toHaveAttribute("href", "/admin/releases/r2")
  const nav = within(screen.getByRole("navigation", { name: "Main" }))
  expect(nav.getByRole("link", { name: "Releases 1 failed" })).toHaveAttribute("href", "/admin/releases")
})

it("makes a release and opens it, and shows why a name is refused", async () => {
  let taken = true
  const { mock, router, user } = await open("/admin/releases", {
    "POST /api/releases": ({ body }) =>
      taken
        ? { status: 422, error: { code: "invalid", message: "no", issues: [{ path: "name", message: "is already used by another release" }] } }
        : { status: 201, data: release({ id: "r1", name: body.name }) },
    "GET /api/releases/r1": { data: release() },
  })
  expect(await screen.findByText(/No releases yet/)).toBeInTheDocument()
  expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Releases" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "New release" }))
  await user.type(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Name" }), "Spring launch")
  await user.click(screen.getByRole("button", { name: "Create" }))
  expect(await screen.findByText("is already used by another release")).toBeInTheDocument()
  taken = false
  await user.click(screen.getByRole("button", { name: "Create" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/releases/r1"))
  expect(mock).toHaveBeenCalledWith("/api/releases", expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "Spring launch" }) }))
  expect(await screen.findByRole("heading", { name: "Spring launch" })).toBeInTheDocument()
})

it("a release lists its entries with their notes", async () => {
  const list = [
    releaseItem({ notes: ["changed"] }),
    releaseItem({ entryId: "b", title: "Menu", notes: ["needs_value"], issues: [{ path: "price", message: "is required" }, { path: "body.1.heading", message: "is required" }] }),
    releaseItem({ entryId: "c", title: "Done", notes: ["nothing_to_publish"] }),
    releaseItem({ entryId: "d", title: "Old hours", action: "unpublish" }),
    releaseItem({ type: "siteSettings", entryId: null, title: null }),
    releaseItem({ type: null, entryId: "e", title: "About", notes: ["gone"] }),
  ]
  const { change, handlers } = serving(release({ list }))
  const { user, mock } = await open("/admin/releases/r1", {
    ...handlers,
    "DELETE /api/releases/r1/items/posts/d": () => change({ list: list.filter((item) => item.entryId !== "d") }),
    "DELETE /api/releases/r1/items/siteSettings": () => change({ list: [list[0]!] }),
  })
  const rows = within(await screen.findByRole("table")).getAllByRole("row").slice(1)
  expect(rows[0]).toHaveTextContent("PostsSpring openingPublishChanged since added")
  expect(within(rows[0]!).getByRole("link", { name: "Spring opening" })).toHaveAttribute("href", "/admin/c/posts/a")
  expect(rows[1]).toHaveTextContent("Price needs a value")
  expect(rows[1]).toHaveTextContent("Body, block 2: Heading needs a value")
  expect(rows[2]).toHaveTextContent("Nothing to publish")
  expect(rows[3]).toHaveTextContent("Unpublish")
  expect(within(rows[4]!).getByRole("link", { name: "Site settings" })).toHaveAttribute("href", "/admin/s/siteSettings")
  expect(rows[5]).toHaveTextContent("AboutPublishNo longer exists")
  expect(within(rows[5]!).queryByRole("link")).toBeNull()
  expect(within(rows[5]!).queryByRole("button")).toBeNull()

  await user.click(screen.getByRole("button", { name: "Remove Old hours" }))
  await waitFor(() => expect(screen.queryByText("Old hours")).toBeNull())
  await user.click(screen.getByRole("button", { name: "Remove Site settings" }))
  await waitFor(() => expect(mock).toHaveBeenCalledWith("/api/releases/r1/items/siteSettings", expect.objectContaining({ method: "DELETE" })))
})

it("Publish now confirms, then shows the release as published", async () => {
  const { change, handlers } = serving(release({ list: [releaseItem(), releaseItem({ entryId: "b" })] }))
  const { user } = await open("/admin/releases/r1", {
    ...handlers,
    "POST /api/releases/r1/publish": () =>
      change({ status: "published", publishedAt: "2026-12-10T00:00:00.000Z", publishedBy: { kind: "user", name: "Ada" }, list: [releaseItem({ publishedVersion: 2 })] }),
  })
  await user.click(await screen.findByRole("button", { name: "Publish now" }))
  const dialog = within(screen.getByRole("dialog"))
  expect(dialog.getByRole("heading", { name: "Publish 2 changes now?" })).toBeInTheDocument()
  expect(dialog.getByText("Visitors see them at once.")).toBeInTheDocument()
  await user.click(dialog.getByRole("button", { name: "Publish" }))
  expect(await screen.findByText(/Published by Ada/)).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull()
})

it("a failed publish shows each problem with a link to the entry", async () => {
  const { change, handlers } = serving(release({ list: [releaseItem({ entryId: "b", title: "Menu" })] }))
  const { user } = await open("/admin/releases/r1", {
    ...handlers,
    "POST /api/releases/r1/publish": () => change({ status: "failed", problems: [problem, { ...problem, title: null, path: "slug", message: "is already used by another entry" }] }),
  })
  await user.click(await screen.findByRole("button", { name: "Publish now" }))
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Publish" }))
  const alert = within(await screen.findByRole("alert"))
  expect(alert.getByText(/Nothing was published/)).toBeInTheDocument()
  const items = alert.getAllByRole("listitem").map((item) => item.textContent)
  expect(items).toEqual(["Menu: Price needs a value", "Untitled: Slug is already used by another entry"])
  expect(alert.getByRole("link", { name: "Menu" })).toHaveAttribute("href", "/admin/c/posts/b")
  expect(screen.getByRole("button", { name: "Publish now" })).toBeInTheDocument()
})

it("Schedule refuses a time in the past, and shows the zone", async () => {
  const { change, handlers } = serving(release({ list: [releaseItem()] }))
  let sent = ""
  const { user } = await open("/admin/releases/r1", {
    ...handlers,
    "POST /api/releases/r1/schedule": ({ body }) => {
      sent = body.at
      return change({ status: "scheduled", publishAt: new Date(body.at).toISOString(), scheduledBy: { kind: "user", name: "Ada" } })
    },
    "POST /api/releases/r1/unschedule": () => change({ status: "open", publishAt: null, scheduledBy: null }),
  })
  await user.click(await screen.findByRole("button", { name: "Schedule…" }))
  const dialog = within(screen.getByRole("dialog"))
  expect(dialog.getByText(new RegExp(Intl.DateTimeFormat().resolvedOptions().timeZone))).toBeInTheDocument()
  fireEvent.change(dialog.getByLabelText("Date"), { target: { value: "2020-03-16" } })
  fireEvent.change(dialog.getByLabelText("Time"), { target: { value: "09:00" } })
  await user.click(dialog.getByRole("button", { name: "Schedule" }))
  expect(dialog.getByText("Choose a time in the future.")).toBeInTheDocument()
  expect(sent).toBe("")
  fireEvent.change(dialog.getByLabelText("Date"), { target: { value: "2030-03-16" } })
  await user.click(dialog.getByRole("button", { name: "Schedule" }))
  expect(await screen.findByText(/Scheduled by Ada/)).toBeInTheDocument()
  expect(sent).toMatch(/^2030-03-16T09:00:00[+-]\d\d:\d\d$/)
  expect(new Date(sent)).toEqual(new Date(2030, 2, 16, 9, 0))

  await user.click(screen.getByRole("button", { name: "Change time…" }))
  expect(within(screen.getByRole("dialog")).getByLabelText("Date")).toHaveValue("2030-03-16")
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }))
  await user.click(screen.getByRole("button", { name: "Unschedule" }))
  expect(await screen.findByRole("button", { name: "Schedule…" })).toBeInTheDocument()
})

it("a scheduled release that is overdue says so, and can be unscheduled", async () => {
  const overdue = release({ status: "scheduled", publishAt: "2026-12-10T00:00:00.000Z", scheduledBy: { kind: "user", name: "Ada" }, list: [releaseItem()] })
  await open("/admin/releases/r1", serving(overdue).handlers)
  expect(await screen.findByText(/Scheduled by Ada for .*, but it couldn't be published yet\. powcket keeps trying/)).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Unschedule" })).toBeEnabled()
})

it("a page that stays open says when a release that was due becomes overdue", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    const due = release({ status: "scheduled", publishAt: new Date(Date.now() - 5_000).toISOString(), list: [releaseItem()] })
    await open("/admin/releases/r1", serving(due).handlers)
    expect(await screen.findByText(/Each entry goes live as its latest draft at that time/)).toBeInTheDocument()
    vi.setSystemTime(Date.now() + 2 * 60_000)
    act(() => void window.dispatchEvent(new Event("visibilitychange"))) // asks again, as it does every 10 seconds
    expect(await screen.findByText(/it couldn't be published yet/)).toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})

it("an empty release can't be published or scheduled", async () => {
  await open("/admin/releases/r1", serving(release()).handlers)
  expect(await screen.findByText(/Add entries from the editor/)).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Publish now" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Schedule…" })).toBeDisabled()
})

it("a published release is read only, and says when it went out late", async () => {
  const start = release({
    status: "published", publishAt: "2026-12-10T00:00:00.000Z", publishedAt: "2026-12-10T02:00:00.000Z", late: true, scheduledBy: { kind: "user", name: "Aina" },
    list: [releaseItem({ publishedVersion: 2 }), releaseItem({ entryId: "b", title: "Gone", notes: ["gone"] })],
  })
  await open("/admin/releases/r1", serving(start).handlers)
  expect(await screen.findByText(/Scheduled by Aina for .*, and published late, at .*, because powcket wasn't running or ran into an error/)).toBeInTheDocument()
  expect(screen.getByRole("table")).toHaveTextContent("Deleted before publishing")
  for (const name of [/^Remove/, /Publish/, /Schedule/, "Rename", "Delete release"]) expect(screen.queryByRole("button", { name })).toBeNull()
})

it("renames and deletes a release", async () => {
  const { change, handlers } = serving(release({ list: [releaseItem()] }))
  const { user, router, mock } = await open("/admin/releases/r1", {
    ...handlers,
    "PATCH /api/releases/r1": ({ body }) => change(body),
    "DELETE /api/releases/r1": { data: null },
  })
  await user.click(await screen.findByRole("button", { name: "Rename" }))
  const name = within(screen.getByRole("dialog")).getByRole("textbox", { name: "Name" })
  expect(name).toHaveValue("Spring launch")
  await user.clear(name)
  await user.type(name, "Autumn")
  await user.click(screen.getByRole("button", { name: "Save" }))
  expect(await screen.findByRole("heading", { name: "Autumn" })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Delete release" }))
  const dialog = within(screen.getByRole("dialog"))
  expect(dialog.getByText(/The drafts of its entries stay as they are/)).toBeInTheDocument()
  await user.click(dialog.getByRole("button", { name: "Delete" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/releases"))
  expect(mock).toHaveBeenCalledWith("/api/releases/r1", expect.objectContaining({ method: "DELETE" }))
})

it("says when a release doesn't exist", async () => {
  await open("/admin/releases/r9", { "GET /api/releases/r9": { status: 404, error: { code: "not_found", message: "There is no release with this id" } } })
  expect(await screen.findByText(/This release doesn't exist/)).toBeInTheDocument()
})
