import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { Webhook } from "../src/api/settings.ts"
import { createAppRouter } from "../src/router.ts"
import { statusWords } from "../src/settings/WebhookSettings.tsx"
import { mockFetch, owner, type Handler } from "./fetch.ts"

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const hook = (change: Partial<Webhook> = {}): Webhook => ({
  id: "w1",
  name: "Website",
  url: "https://api.example.com/build",
  enabled: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  lastSentAt: null,
  failingSince: null,
  problem: null,
  nextAttemptAt: null,
  droppedAt: null,
  waiting: 0,
  skipped: false,
  ...change,
})
const MINUTE = 60_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const failing = () => ({ failingSince: ago(60 * MINUTE), problem: "it answered 500", waiting: 4, nextAttemptAt: ago(-4.5 * MINUTE) })

async function open(webhooks: Webhook[], handlers: Record<string, Handler> = {}, user: object = owner) {
  const db = { webhooks }
  const mock = mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user } },
    "GET /api/schema": { data: { collections: { posts: { fields: {} } } } },
    "POST /api/content/posts/query": { data: [] },
    "POST /api/content/posts/query/count": { data: 0 },
    "GET /api/webhooks": () => ({ data: db.webhooks }),
    "PATCH /api/webhooks/w1": ({ body }) => ({ data: (db.webhooks = [{ ...db.webhooks[0]!, ...body }])[0] }),
    ...handlers,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: ["/admin/settings/webhooks"] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  const sent = (key: string) =>
    mock.mock.calls.filter(([url, init]) => `${init?.method ?? "GET"} ${url}` === key).map(([, init]) => (typeof init?.body === "string" ? JSON.parse(init.body) : undefined))
  return { router, db, sent, queryClient, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) }
}
const item = async (name = "Website") => within(await screen.findByRole("listitem", { name }))
const button = (name: string) => screen.getByRole("button", { name })

test("says how each webhook is doing", () => {
  const now = new Date("2026-12-14T10:12:00")
  const at = (time: string) => new Date(`2026-12-${time}`).toISOString()
  const words = (change: Partial<Webhook>) => statusWords(hook(change), now, "en-GB")
  expect(words({})).toBe("Nothing sent yet.")
  expect(words({ lastSentAt: at("14T10:10:00") })).toBe("Working. Last sent 2 min ago.")
  const problem = { failingSince: at("14T09:12:00"), problem: "it answered 500", waiting: 4, nextAttemptAt: at("14T10:17:00") }
  expect(words(problem)).toBe("Failing since 09:12: it answered 500. 4 events are waiting. Next try in 5 min.")
  expect(words({ ...problem, waiting: 1, nextAttemptAt: at("14T10:12:10") })).toBe("Failing since 09:12: it answered 500. 1 event is waiting. Next try in a moment.")
  expect(words({ ...problem, failingSince: at("12T09:12:00"), waiting: 0, nextAttemptAt: at("14T16:10:00") })).toBe("Failing since 12 Dec, 09:12: it answered 500. Nothing is waiting.")
  expect(words({ ...problem, nextAttemptAt: at("14T16:12:00") })).toContain("Next try in 6 hr")
  expect(words({ ...problem, enabled: false })).toBe("Off.")
  expect(words({ ...problem, skipped: true })).toBe("Not called from powcket dev.")
  expect(words({ lastSentAt: at("14T10:10:00"), droppedAt: at("13T10:00:00") })).toBe("Working. Last sent 2 min ago. Some events were dropped after 3 days. Rebuild your website to catch up.")
  expect(words({ droppedAt: "2026-10-01T00:00:00.000Z" })).toBe("Nothing sent yet.")
})

test("adding a webhook shows its secret once", async () => {
  const { db, sent, user, queryClient } = await open([], {
    "POST /api/webhooks": ({ body }) => {
      if (!body.url.startsWith("http")) return { status: 422, error: { code: "invalid", message: "x", issues: [{ path: "url", message: "must be an address that starts with https:// or http://" }] } }
      db.webhooks = [hook(body)]
      return { status: 201, data: { webhook: db.webhooks[0], secret: "whsec_abc" } }
    },
  })
  expect(await screen.findByText("No webhooks yet. Add one to tell your website when content changes.")).toBeVisible()
  expect(within(screen.getByRole("navigation", { name: "Settings" })).getByRole("link", { name: "Webhooks" })).toHaveAttribute("aria-current", "page")
  await user.click(button("Add webhook"))
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Website")
  const address = screen.getByRole("textbox", { name: "Address" })
  await user.type(address, "api.example.com")
  await user.click(button("Add"))
  await waitFor(() => expect(address).toBeInvalid())
  expect(screen.getByText("must be an address that starts with https:// or http://")).toBeVisible()
  await user.clear(address)
  await user.type(address, "https://api.example.com/build")
  await user.click(button("Add"))
  expect(await screen.findByRole("textbox", { name: "Secret" })).toHaveValue("whsec_abc")
  expect(button("Copy")).toBeVisible()
  expect(sent("POST /api/webhooks")[1]).toEqual({ name: "Website", url: "https://api.example.com/build" })
  expect((await item()).getByText("Nothing sent yet.")).toBeVisible()
  await user.click(button("Done"))
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(button("Add webhook")).toHaveFocus()
  await act(() => vi.advanceTimersByTimeAsync(10))
  expect(JSON.stringify(queryClient.getMutationCache().getAll().map((mutation) => mutation.state.data))).not.toContain("whsec_")
})

test("Send test says whether it arrived", async () => {
  const answers = [null, "it answered 404"]
  const { user } = await open([hook()], { "POST /api/webhooks/w1/test": () => ({ data: { problem: answers.shift() } }) })
  const { getByRole, findByText, queryByText } = await item()
  await user.click(getByRole("button", { name: "Send test to Website" }))
  expect(await findByText("The test arrived.")).toBeVisible()
  await user.click(getByRole("button", { name: "Send test to Website" }))
  expect(await findByText("The test failed: it answered 404.")).toBeVisible()
  expect(queryByText("The test arrived.")).toBeNull()
})

test("Try now is there while it fails", async () => {
  const { db, user } = await open([hook(failing())], {
    "POST /api/webhooks/w1/retry": () => ({ data: (db.webhooks = [hook({ lastSentAt: ago(0) })])[0] }),
  })
  const row = await item()
  expect(row.getByText(/^Failing since .*: it answered 500\. 4 events are waiting\. Next try in 5/)).toBeVisible()
  await user.click(row.getByRole("button", { name: "Try now: Website" }))
  expect(await row.findByText(/^Working\. Last sent /)).toBeVisible()
  expect(row.queryByRole("button", { name: "Try now: Website" })).toBeNull()
})

test("edits the name, the address and whether it is on", async () => {
  const { sent, user } = await open([hook()])
  await user.click((await item()).getByRole("button", { name: "Edit Website" }))
  const form = within(screen.getByRole("form", { name: "Edit Website" }))
  expect(form.getByRole("textbox", { name: "Name" })).toHaveFocus()
  await user.type(form.getByRole("textbox", { name: "Name" }), "!")
  await user.type(form.getByRole("textbox", { name: "Address" }), "/2")
  await user.click(form.getByRole("switch", { name: "On" }))
  await user.click(form.getByRole("button", { name: "Save" }))
  const row = await item("Website!")
  expect(row.getByText("Off.")).toBeVisible()
  expect(row.getByText("https://api.example.com/build/2")).toBeVisible()
  expect(sent("PATCH /api/webhooks/w1")).toEqual([{ name: "Website!", url: "https://api.example.com/build/2", enabled: false }])
  expect(row.getByRole("button", { name: "Edit Website!" })).toHaveFocus()
})

test("a new secret asks first, and is shown once", async () => {
  const { user, sent } = await open([hook()], { "POST /api/webhooks/w1/secret": { data: { webhook: hook(), secret: "whsec_new" } } })
  await user.click((await item()).getByRole("button", { name: "Edit Website" }))
  await user.click(button("New secret"))
  const dialog = within(screen.getByRole("dialog"))
  expect(dialog.getByText("Your website refuses webhooks until it has the new secret.")).toBeVisible()
  expect(sent("POST /api/webhooks/w1/secret")).toHaveLength(0)
  await user.click(dialog.getByRole("button", { name: "Make a new secret" }))
  expect(await screen.findByRole("textbox", { name: "Secret" })).toHaveValue("whsec_new")
  await user.click(button("Done"))
  expect(screen.queryByRole("textbox", { name: "Secret" })).toBeNull()
  expect(button("Edit Website")).toHaveFocus()
})

test("deleting asks first", async () => {
  const { db, user } = await open([hook()], {
    "DELETE /api/webhooks/w1": () => {
      db.webhooks = []
      return { data: null }
    },
  })
  await user.click((await item()).getByRole("button", { name: "Delete Website" }))
  expect(db.webhooks).toHaveLength(1)
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }))
  expect(await screen.findByText(/^No webhooks yet\./)).toBeVisible()
})

test("stays up to date, also while something is being edited", async () => {
  const { db, user } = await open([hook(), hook({ id: "w2", name: "Search" })])
  await user.click((await item()).getByRole("button", { name: "Edit Website" }))
  await user.type(screen.getByRole("textbox", { name: "Name" }), "!")
  db.webhooks = [hook({ name: "Other" }), hook({ id: "w2", name: "Search", ...failing() })]
  await act(() => vi.advanceTimersByTimeAsync(10_500))
  expect((await item("Search")).getByText(/^Failing since/)).toBeVisible()
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Website!")
})

test("says when something can't be done", async () => {
  const { user } = await open([hook()], { "POST /api/webhooks/w1/test": { status: 500, error: { code: "internal", message: "Something broke" } } })
  await user.click((await item()).getByRole("button", { name: "Send test to Website" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Something broke")
})

test("editors can't open it", async () => {
  const { router } = await open([], {}, { ...owner, role: "editor" })
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/posts"))
})
