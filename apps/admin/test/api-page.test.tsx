import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const schema = {
  collections: {
    news: { fields: { title: { type: "text", required: true }, cover: { type: "media" }, body: { type: "blocks", allow: ["hero"] } } },
    authors: { fields: { name: { type: "text" } } },
  },
  singletons: { siteSettings: { fields: { siteName: { type: "text" } } } },
  blocks: { hero: { fields: { heading: { type: "text", required: true } } } },
}
const live = { id: "n1", version: 2, createdAt: "2026-12-02T09:00:00.000Z", updatedAt: "2026-12-10T08:40:00.000Z", publishedAt: "2026-12-03T09:00:00.000Z", title: "Spring opening hours", cover: { id: "f1" }, body: [] }

const queryIn = (url: string) => JSON.parse(new URL(url, "http://x").searchParams.get("q") ?? "{}")
/** Answers with the entry when it is published, or when drafts are asked for. */
function serve({ published = true, extra = {} }: { published?: boolean; extra?: Record<string, Handler> } = {}) {
  return mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: { ...owner, role: "editor" } } },
    "GET /api/schema": { data: schema },
    "GET /api/content/news": ({ url }) => ({ data: published || queryIn(url).stage === "draft" ? [live] : [] }),
    "GET /api/content/authors": { data: [] },
    "GET /api/singletons/siteSettings": { data: null },
    "POST /api/content/news/query": { data: [{ ...live, publishedVersion: 2, updatedBy: null }] },
    "POST /api/content/news/query/count": { data: 1 },
    ...extra,
  })
}
const asked = (mock: ReturnType<typeof mockFetch>) =>
  mock.mock.calls.filter(([url, init]) => String(url).startsWith("/api/content/news") && init?.method === "GET").map(([url]) => queryIn(String(url)))

async function open(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return router
}
const response = () => screen.findByRole("region", { name: "Response" })

it("opens from the list, and shows the request, the real answer and every field in it", async () => {
  serve()
  const router = await open("/admin/c/news")
  await userEvent.click(await screen.findByRole("button", { name: "API" }))
  expect(await screen.findByRole("heading", { level: 1, name: "API" })).toBeInTheDocument()
  expect(router.state.location.pathname).toBe("/c/news/api")

  const shown = JSON.parse((await within(await response()).findByText(/Spring opening hours/)).textContent!)
  expect(shown).toEqual({ data: [live] })
  // Every key of the answer is explained
  const fields = within(screen.getByRole("table", { name: "Fields" }))
  for (const key of Object.keys(live)) expect(fields.getByRole("rowheader", { name: key })).toBeInTheDocument()
  expect(within(screen.getByRole("table", { name: "hero" })).getByRole("rowheader", { name: "heading" })).toBeInTheDocument()
  expect(screen.getByText(/cms\.news\.find/)).toBeInTheDocument()
})

it("asks again, and changes the code and the fields, when files are included or drafts are chosen", async () => {
  const mock = serve()
  await open("/admin/c/news/api")
  await within(await response()).findByText(/Spring opening hours/)
  await userEvent.click(screen.getByRole("switch", { name: "Include files and linked entries" }))
  expect(within(screen.getByRole("table", { name: "Fields" })).getByText(/\{ id, url, name/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole("radio", { name: "Drafts" }))
  expect(screen.getByText(/stage: "draft"/)).toBeInTheDocument()
  expect(screen.getByRole("rowheader", { name: "updatedBy" })).toBeInTheDocument()
  await within(await response()).findByText(/Spring opening hours/)
  expect(asked(mock)).toEqual([
    { limit: 1 },
    { include: { cover: true, body: true }, limit: 1 },
    { include: { cover: true, body: true }, stage: "draft", limit: 1 },
  ])
})

it("shows one entry when opened from it, and says why an unpublished one is missing", async () => {
  const mock = serve({ published: false })
  const router = await open("/admin/c/news/n1")
  await userEvent.click(within(await screen.findByRole("complementary", { name: "Details" })).getByRole("button", { name: "API response" }))
  expect(router.state.location.search).toEqual({ entry: "n1" })
  expect(await within(await response()).findByText(/This entry isn't published/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole("button", { name: "Show the draft" }))
  expect(await within(await response()).findByText(/Spring opening hours/)).toBeInTheDocument()
  expect(asked(mock)[0]).toEqual({ where: { id: "n1" }, limit: 1 })
})

it("has no include switch when there is nothing to include", async () => {
  serve()
  await open("/admin/c/authors/api")
  expect(await within(await response()).findByText(/Nothing is published/)).toBeInTheDocument()
  expect(screen.queryByRole("switch")).not.toBeInTheDocument()
})

it("works for a singleton", async () => {
  serve({ extra: { "GET /api/singletons/siteSettings": { data: { ...live, siteName: "Harbour" } } } })
  await open("/admin/s/siteSettings/api")
  expect(await within(await response()).findByText(/Harbour/)).toBeInTheDocument()
  expect(screen.getByText(/cms\.siteSettings\.get\(\)/)).toBeInTheDocument()
})

it("says what went wrong, and tries again", async () => {
  let down = true
  serve({ extra: { "GET /api/content/news": () => (down ? { status: 500, error: { code: "internal", message: "It broke" } } : { data: [live] }) } })
  await open("/admin/c/news/api")
  expect(await screen.findByRole("alert")).toHaveTextContent("It broke")
  down = false
  await userEvent.click(screen.getByRole("button", { name: "Try again" }))
  expect(await within(await response()).findByText(/Spring opening hours/)).toBeInTheDocument()
})

it("copies the code, or selects it when the clipboard is refused", async () => {
  serve()
  const user = userEvent.setup()
  await open("/admin/c/news/api")
  await user.click(await screen.findByRole("button", { name: "Copy SDK code" }))
  expect(await navigator.clipboard.readText()).toContain("cms.news.find")
  expect(screen.getByText("Copied")).toBeInTheDocument()
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("refused"))
  await user.click(screen.getByRole("button", { name: "Copy curl command" }))
  expect(await screen.findByText(/^Press .* to copy$/)).toBeInTheDocument()
  expect(String(window.getSelection())).toContain("curl -G")
})

it("says when there is no such collection", async () => {
  serve()
  await open("/admin/c/nothing/api")
  expect(await screen.findByText("There is no collection called nothing.")).toBeInTheDocument()
})
