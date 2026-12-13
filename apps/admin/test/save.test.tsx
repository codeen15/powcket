import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const schema = {
  collections: {
    news: {
      id: "c_news",
      label: "Newsroom",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        category: { id: "f_category", type: "select", options: ["Company", "Product"] },
      },
    },
    authors: { id: "c_authors", fields: { name: { id: "f_name", type: "text" } } },
  },
  blocks: { hero: { id: "b_hero", fields: { heading: { id: "f_heading", type: "text" } } } },
}

const LOCKED = "Locked in production. Content types match the deployed schema file. Unlock to edit them here, then run powcket pull to bring the changes into your code."
const STALE = "Someone saved a change to the content types since you opened them. Reload to see it. Your unsaved changes will be lost."
const FILE_CHANGED = "The schema file changed on disk. Reload to see the latest version."

const dev = { schema, revision: "r_abcd", mode: "dev", file: "/srv/site/powcket.schema.ts", lock: null }
const unlockedLock = { locked: false, changedBy: { name: "Ada" }, changedAt: "2026-12-13T10:00:00.000Z" }
const unlocked = { ...dev, mode: "production", file: null, lock: unlockedLock }

const plan = (extra: Partial<{ changes: string[]; losses: unknown[]; blocked: unknown[]; warnings: string[] }> = {}) => ({
  changes: [],
  losses: [],
  blocked: [],
  warnings: [],
  ...extra,
})

function serve(handlers: Record<string, Handler> = {}, state: unknown = dev) {
  return mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": { data: schema },
    "GET /api/schema/state": { data: state },
    ...handlers,
  })
}

async function open(url = "/admin/content-types?type=collections.authors") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  await screen.findByRole("navigation", { name: "Types" })
  return { router, queryClient }
}

const calls = (mock: ReturnType<typeof serve>, key: string) =>
  mock.mock.calls
    .filter(([url, init]) => `${init?.method ?? "GET"} ${String(url).split("?")[0]}` === key)
    .map(([, init]) => (typeof init?.body === "string" ? JSON.parse(init.body) : undefined))

const label = () => screen.getByRole("textbox", { name: "Label" })
const saveKey = () => screen.getByRole("button", { name: "Save changes" })
const summary = () => within(screen.getByRole("dialog", { name: "Save changes?" }))
const confirmKey = () => summary().getByRole("button", { name: "Save changes" })

/** Gives Authors a label: one unsaved change. */
async function change(user: ReturnType<typeof userEvent.setup>, text = "Writers") {
  await user.type(label(), text)
  expect(screen.getByText("1 unsaved change")).toBeInTheDocument()
}

it("save shows the summary from the server", async () => {
  const user = userEvent.setup()
  const mock = serve({
    "POST /api/schema/check": {
      data: plan({ changes: ["Change the label of authors", "Add field Bio to authors"], warnings: ["1 published entry has no value"] }),
    },
  })
  await open()
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull()

  // A problem in the working copy keeps Save disabled, with the reason
  const name = screen.getByRole("textbox", { name: "Name in code" })
  await user.clear(name)
  await user.paste("then")
  expect(await screen.findByText("Name in code is a reserved name")).toBeInTheDocument()
  expect(saveKey()).toBeDisabled()
  expect(screen.getByText("Fix the problems marked above first")).toBeInTheDocument()
  await user.clear(name)
  await user.paste("authors")
  await waitFor(() => expect(screen.queryByText(/unsaved change/)).toBeNull())

  await change(user)
  expect(saveKey()).toBeEnabled()
  expect(screen.queryByText("Fix the problems marked above first")).toBeNull()
  await user.click(saveKey())

  const dialog = summary()
  expect(calls(mock, "POST /api/schema/check")).toEqual([
    { schema: { ...schema, collections: { ...schema.collections, authors: { ...schema.collections.authors, label: "Writers" } } }, base: "r_abcd" },
  ])
  const changes = within(dialog.getByRole("region", { name: "Changes" }))
  expect(changes.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Change the label of authors", "Add field Bio to authors"])
  expect(within(dialog.getByRole("region", { name: "Warnings" })).getByText("1 published entry has no value")).toBeInTheDocument()
  // Empty sections don't show
  expect(dialog.queryByRole("region", { name: "Content that will be lost" })).toBeNull()
  expect(dialog.queryByRole("region", { name: "Content that has to be fixed first" })).toBeNull()
  expect(dialog.queryByRole("checkbox")).toBeNull()
  expect(confirmKey()).toBeEnabled()

  // Cancel writes nothing and keeps the changes
  await user.click(dialog.getByRole("button", { name: "Cancel" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(calls(mock, "PUT /api/schema")).toEqual([])
  expect(label()).toHaveValue("Writers")
})

it("losses need the tick box", async () => {
  const user = userEvent.setup()
  const losses = [
    { path: "collections.news.fields.category", message: "values that don't fit the new settings will be deleted", entries: 3 },
    { path: "blocks.hero", message: "will be deleted", entries: 1 },
  ]
  const mock = serve({
    "POST /api/schema/check": { data: plan({ changes: ["Remove block hero"], losses }) },
    "PUT /api/schema": { data: plan({ losses }) },
  })
  await open()
  await change(user)
  await user.click(saveKey())

  const lost = within(summary().getByRole("region", { name: "Content that will be lost" }))
  expect(lost.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Category on Newsroom, 3 entries: values that don't fit the new settings will be deleted",
    "Hero, 1 entry: will be deleted",
  ])
  // 4 entries in all: the tick is enough
  expect(summary().queryByRole("textbox")).toBeNull()
  expect(confirmKey()).toBeDisabled()
  await user.click(summary().getByRole("checkbox", { name: "Delete this content" }))
  expect(confirmKey()).toBeEnabled()
  await user.click(confirmKey())

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(calls(mock, "PUT /api/schema")).toEqual([
    { schema: expect.objectContaining({ collections: expect.anything() }), base: "r_abcd", allowDestructive: true, losses },
  ])
})

it("more than 10 entries also need the name typed", async () => {
  const user = userEvent.setup()
  const losses = [
    { path: "collections.news.fields.category", message: "will be deleted", entries: 7 },
    { path: "collections.authors", message: "will be deleted", entries: 5 },
  ]
  serve({ "POST /api/schema/check": { data: plan({ losses }) } })
  await open()
  await change(user)
  await user.click(saveKey())

  await user.click(summary().getByRole("checkbox", { name: "Delete this content" }))
  expect(confirmKey()).toBeDisabled()
  // The first loss is on News, which has a label of its own: either the label or the name in code will do
  const typed = summary().getByRole("textbox", { name: "To confirm, type Newsroom or its name in code, news" })
  await user.type(typed, "wrong")
  expect(confirmKey()).toBeDisabled()
  await user.clear(typed)
  await user.type(typed, "NEWS")
  expect(confirmKey()).toBeEnabled()
  await user.clear(typed)
  await user.type(typed, "newsroom")
  expect(confirmKey()).toBeEnabled()

  // Without the tick, the name alone isn't enough
  await user.click(summary().getByRole("checkbox", { name: "Delete this content" }))
  expect(confirmKey()).toBeDisabled()
})

it("blocked changes cannot be saved", async () => {
  const user = userEvent.setup()
  const blocked = [{ path: "collections.news.fields.title", message: "has repeated values, so it can't be unique", entries: 2 }]
  serve({ "POST /api/schema/check": { data: plan({ changes: ["Make title unique on news"], blocked }) } })
  await open()
  await change(user)
  await user.click(saveKey())

  const fix = within(summary().getByRole("region", { name: "Content that has to be fixed first" }))
  expect(fix.getByRole("listitem")).toHaveTextContent("Title on Newsroom, 2 entries: has repeated values, so it can't be unique")
  expect(confirmKey()).toBeDisabled()
  expect(confirmKey()).toHaveAccessibleDescription("Fix the content listed above first, then save again.")
})

it("a stale answer offers reload and keeps nothing", async () => {
  const user = userEvent.setup()
  const newer = {
    ...dev,
    revision: "r_new",
    schema: { ...schema, collections: { ...schema.collections, events: { id: "c_events", fields: {} } } },
  }
  let state: unknown = dev
  const mock = serve({
    "GET /api/schema/state": () => ({ data: state }),
    "POST /api/schema/check": { data: plan({ changes: ["Change the label of authors"] }) },
    "PUT /api/schema": { status: 409, error: { code: "stale", message: "The schema changed since this change was made." } },
  })
  const { queryClient } = await open()
  await change(user)

  // Another tab saves. A refresh brings the newer state, but the working copy stays based on the revision it came from.
  state = newer
  await act(() => queryClient.refetchQueries({ queryKey: ["schema-state"] }))
  expect(screen.queryByRole("link", { name: /^Events/ })).toBeNull()

  await user.click(saveKey())
  expect(calls(mock, "POST /api/schema/check")[0].base).toBe("r_abcd")
  await user.click(confirmKey())
  expect(calls(mock, "PUT /api/schema")[0].base).toBe("r_abcd")

  const dialog = within(await screen.findByRole("dialog", { name: "The content types changed" }))
  expect(dialog.getByText(STALE)).toBeInTheDocument()
  expect(dialog.getAllByRole("button").map((button) => button.textContent)).toEqual(["Reload"])
  // Esc doesn't leave the builder with a save that can't succeed
  await user.keyboard("{Escape}")
  expect(screen.getByRole("dialog", { name: "The content types changed" })).toBeInTheDocument()

  await user.click(dialog.getByRole("button", { name: "Reload" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(within(screen.getByRole("navigation", { name: "Types" })).getByRole("link", { name: /^Events/ })).toBeInTheDocument()
  expect(label()).toHaveValue("")
  expect(screen.queryByText(/unsaved change/)).toBeNull()

  // The next save is based on the revision it reloaded
  await change(user)
  await user.click(saveKey())
  expect(calls(mock, "POST /api/schema/check")[1].base).toBe("r_new")
})

it("a file changed answer offers reload, or keeps the changes", async () => {
  const user = userEvent.setup()
  serve({
    "POST /api/schema/check": { data: plan({ changes: ["Change the label of authors"] }) },
    "PUT /api/schema": { status: 409, error: { code: "file_changed", message: FILE_CHANGED } },
  })
  await open()
  await change(user)
  await user.click(saveKey())
  await user.click(confirmKey())

  const dialog = within(await screen.findByRole("dialog", { name: "The content types changed" }))
  expect(dialog.getByText(FILE_CHANGED)).toBeInTheDocument()
  expect(dialog.getAllByRole("button").map((button) => button.textContent)).toEqual(["Keep editing", "Reload"])
  await user.click(dialog.getByRole("button", { name: "Keep editing" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(label()).toHaveValue("Writers")
  expect(screen.getByText("1 unsaved change")).toBeInTheDocument()
})

it("a locked answer shows the lock banner and keeps the changes visible", async () => {
  const user = userEvent.setup()
  let state: unknown = unlocked
  const mock = serve(
    {
      "GET /api/schema/state": () => ({ data: state }),
      "POST /api/schema/check": { data: plan({ changes: ["Change the label of authors"] }) },
      "PUT /api/schema": () => {
        // Another owner locked it in the meantime
        state = { ...unlocked, lock: { ...unlockedLock, locked: true } }
        return { status: 409, error: { code: "locked", message: "The schema is locked. Unlock it to change content types here." } }
      },
    },
    unlocked,
  )
  await open()
  await change(user)
  await user.click(saveKey())
  await user.click(confirmKey())

  expect(await screen.findByText((_, element) => element?.textContent === LOCKED && element.tagName === "P")).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(label()).toHaveValue("Writers")
  expect(label()).toBeDisabled()
  expect(screen.getByText("1 unsaved change")).toBeInTheDocument()
  expect(screen.getByText("Unlock editing to save your changes.")).toBeInTheDocument()
  expect(saveKey()).toBeDisabled()
  expect(calls(mock, "PUT /api/schema")).toHaveLength(1)
  // Focus doesn't fall to the page when the summary closes and the form turns read-only
  await waitFor(() => expect(screen.getByRole("button", { name: "Unlock editing" })).toHaveFocus())
})

it("a failed check shows why until the working copy changes", async () => {
  const user = userEvent.setup()
  serve({ "POST /api/schema/check": { status: 500, error: { code: "internal", message: "Something went wrong on the server." } } })
  await open()
  await change(user)
  await user.click(saveKey())
  expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on the server.")
  await user.type(label(), "s")
  expect(screen.queryByText("Something went wrong on the server.")).toBeNull()
})

it("losses_changed shows the new summary", async () => {
  const user = userEvent.setup()
  const before = [{ path: "collections.news.fields.category", message: "will be deleted", entries: 3 }]
  const after = [{ path: "collections.news.fields.category", message: "will be deleted", entries: 5 }]
  let puts = 0
  const mock = serve({
    "POST /api/schema/check": { data: plan({ losses: before }) },
    "PUT /api/schema": () =>
      ++puts === 1
        ? {
            status: 409,
            error: { code: "losses_changed", message: "This would now delete more content than the summary showed.", plan: plan({ losses: after }) },
          }
        : { data: plan({ losses: after }) },
    "GET /api/schema/state": { data: dev },
  })
  await open()
  await change(user)
  await user.click(saveKey())
  expect(summary().getByText("Category on Newsroom, 3 entries: will be deleted")).toBeInTheDocument()
  await user.click(summary().getByRole("checkbox", { name: "Delete this content" }))
  await user.click(confirmKey())

  // The new summary asks again
  expect(await summary().findByText("Category on Newsroom, 5 entries: will be deleted")).toBeInTheDocument()
  expect(summary().getByText("This would now delete more content than the summary showed.")).toBeInTheDocument()
  expect(summary().getByRole("checkbox", { name: "Delete this content" })).not.toBeChecked()
  expect(confirmKey()).toBeDisabled()
  await user.click(summary().getByRole("checkbox", { name: "Delete this content" }))
  await user.click(confirmKey())

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(calls(mock, "PUT /api/schema").map((body) => body.losses)).toEqual([before, after])
})

it("an invalid answer closes the summary and shows the issues in place", async () => {
  const user = userEvent.setup()
  serve({
    "POST /api/schema/check": {
      status: 422,
      error: { code: "invalid", message: "The schema isn't valid", issues: [{ path: "collections.authors.label", message: "is taken" }] },
    },
  })
  await open()
  await change(user)
  await user.click(saveKey())

  expect(await screen.findByText("Label is taken")).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(saveKey()).toBeDisabled()
  expect(screen.getByText("Fix the problems marked above first")).toBeInTheDocument()

  // The server's issues were about the schema it was sent: a change clears them
  await user.type(label(), "s")
  expect(screen.queryByText("Label is taken")).toBeNull()
  expect(saveKey()).toBeEnabled()
})

it("a successful save refreshes the schema and clears the bar", async () => {
  const user = userEvent.setup()
  const saved = { ...dev, revision: "r_next" }
  let state: unknown = dev
  const mock = serve({
    "GET /api/schema/state": () => ({ data: state }),
    "POST /api/schema/check": { data: plan({ changes: ["Change the label of authors"] }) },
    "PUT /api/schema": ({ body }) => {
      state = { ...saved, schema: body.schema }
      return { data: plan({ changes: ["Change the label of authors"] }) }
    },
  })
  await open()
  await change(user)
  await user.click(saveKey())
  const schemaReads = calls(mock, "GET /api/schema").length
  await user.click(confirmKey())

  expect(await screen.findByText("Saved")).toBeInTheDocument()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.queryByText(/unsaved change/)).toBeNull()
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull()
  expect(label()).toHaveValue("Writers")
  // The rest of the admin reads the schema again
  await waitFor(() => expect(calls(mock, "GET /api/schema").length).toBeGreaterThan(schemaReads))

  // The next change is counted from what was saved, and based on the new revision
  await user.type(label(), "!")
  expect(screen.getByText("1 unsaved change")).toBeInTheDocument()
  expect(screen.queryByText("Saved")).toBeNull()
  await user.click(saveKey())
  expect(calls(mock, "POST /api/schema/check")[1].base).toBe("r_next")
})

it("discard asks, then resets to the saved schema", async () => {
  const user = userEvent.setup()
  serve()
  await open()
  await change(user)

  await user.click(screen.getByRole("button", { name: "Discard" }))
  let dialog = within(screen.getByRole("dialog", { name: "Discard changes?" }))
  expect(dialog.getByText("Your unsaved changes will be lost.")).toBeInTheDocument()
  await user.click(dialog.getByRole("button", { name: "Cancel" }))
  expect(label()).toHaveValue("Writers")

  await user.click(screen.getByRole("button", { name: "Discard" }))
  dialog = within(screen.getByRole("dialog", { name: "Discard changes?" }))
  await user.click(dialog.getByRole("button", { name: "Discard" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(label()).toHaveValue("")
  expect(screen.queryByText(/unsaved change/)).toBeNull()
})

it("locking with unsaved changes asks first, then drops them", async () => {
  const user = userEvent.setup()
  let state: unknown = unlocked
  const mock = serve(
    {
      "GET /api/schema/state": () => ({ data: state }),
      "POST /api/schema/lock": () => {
        state = { ...unlocked, lock: { ...unlockedLock, locked: true } }
        return { data: { ...unlockedLock, locked: true } }
      },
    },
    unlocked,
  )
  await open()
  await change(user)

  await user.click(screen.getByRole("button", { name: "Lock" }))
  let dialog = within(screen.getByRole("dialog", { name: "Lock editing?" }))
  expect(dialog.getByText("Your unsaved changes will be lost.")).toBeInTheDocument()
  await user.click(dialog.getByRole("button", { name: "Cancel" }))
  expect(calls(mock, "POST /api/schema/lock")).toEqual([])
  expect(label()).toHaveValue("Writers")

  await user.click(screen.getByRole("button", { name: "Lock" }))
  dialog = within(screen.getByRole("dialog", { name: "Lock editing?" }))
  await user.click(dialog.getByRole("button", { name: "Lock" }))
  expect(await screen.findByText((_, element) => element?.textContent === LOCKED && element.tagName === "P")).toBeInTheDocument()
  expect(calls(mock, "POST /api/schema/lock")).toHaveLength(1)
  expect(label()).toHaveValue("")
  expect(label()).toBeDisabled()
  expect(screen.queryByText(/unsaved change/)).toBeNull()
})

/** Answers a logout, after which nobody is logged in. */
function loggingOut(): Record<string, Handler> {
  let user: typeof owner | null = owner
  return {
    "GET /api/auth": () => ({ data: { needsSetup: false, user } }),
    "POST /api/auth/logout": () => {
      user = null
      return { data: null }
    },
  }
}

it("logging out with unsaved changes asks first", async () => {
  const user = userEvent.setup()
  const mock = serve(loggingOut())
  const { router } = await open()
  await change(user)

  await user.click(screen.getByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  let dialog = within(await screen.findByRole("dialog", { name: "Leave without saving?" }))
  expect(dialog.getByText("Your unsaved changes will be lost.")).toBeInTheDocument()
  await user.click(dialog.getByRole("button", { name: "Stay" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(calls(mock, "POST /api/auth/logout")).toEqual([])
  expect(router.state.location.pathname).toBe("/content-types")
  expect(label()).toHaveValue("Writers")

  await user.click(screen.getByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  dialog = within(await screen.findByRole("dialog", { name: "Leave without saving?" }))
  await user.click(dialog.getByRole("button", { name: "Leave" }))
  await waitFor(() => expect(router.state.location.pathname).toBe("/login"))
  expect(calls(mock, "POST /api/auth/logout")).toHaveLength(1)
})

it("logging out without changes doesn't ask", async () => {
  const user = userEvent.setup()
  serve(loggingOut())
  const { router } = await open()
  await user.click(screen.getByRole("button", { name: /Ada/ }))
  await user.click(screen.getByRole("button", { name: "Log out" }))
  await waitFor(() => expect(router.state.location.pathname).toBe("/login"))
  expect(screen.queryByRole("dialog", { name: "Leave without saving?" })).toBeNull()
})
