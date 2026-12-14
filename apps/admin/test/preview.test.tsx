import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Reply } from "./fetch.ts"

const windowIs = (size: "wide" | "narrow") =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: size === "wide" && query.includes("min-width"), addEventListener() {}, removeEventListener() {} }))
const MINUTE = 60 * 1000
const SITE = "https://www.example.com"

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  windowIs("wide")
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const schema = {
  collections: {
    news: { previewUrl: "/news/{slug}", fields: { title: { type: "text" }, slug: { type: "slug" } } },
    tags: { fields: { title: { type: "text" } } },
  },
  singletons: { home: { previewUrl: "/", fields: { title: { type: "text" } } } },
}

type Options = { user?: object; preview?: (entry: any, count: number) => Reply; save?: () => Reply | undefined }

/** One news entry. Each preview gets its own key: k1, k2 and so on. */
function serve({ user = owner, preview, save }: Options = {}) {
  let entry: any = { id: "n1", title: "Spring opening", slug: "spring", version: 1, publishedVersion: null, updatedBy: null, createdAt: "2026-12-02T09:00:00.000Z", updatedAt: "2026-12-02T09:00:00.000Z", publishedAt: null }
  const asked: unknown[] = []
  mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user } },
    "GET /api/schema": { data: schema },
    "POST /api/content/news/query": () => ({ data: [entry] }),
    "POST /api/content/tags/query": () => ({ data: [entry] }),
    "POST /api/content/news": ({ body }) => ({ data: (entry = { ...entry, slug: null, ...body, id: "n2" }) }),
    "PATCH /api/content/news/n1": ({ body: { version: _version, ...values } }) =>
      save?.() ?? { data: (entry = { ...entry, ...values, version: entry.version + 1 }) },
    "GET /api/singletons/home": { data: null },
    "POST /api/preview": ({ body }) => {
      asked.push(body)
      return preview?.(entry, asked.length) ?? { data: { url: `${SITE}/news/${entry.slug}?powcket-preview=k${asked.length}` } }
    },
  })
  return { asked }
}

async function open(path = "/admin/c/news/n1") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [path] }))
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  await screen.findByRole("textbox", { name: "Title" })
  return { router, view, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) }
}

const button = () => screen.getByRole("button", { name: "Preview" })
const pane = () => screen.findByRole("complementary", { name: "Preview" })
const findFrame = () => screen.findByTitle<HTMLIFrameElement>(/^Preview of /)
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
async function type(user: ReturnType<typeof userEvent.setup>, name: string, text: string) {
  await user.type(screen.getByRole("textbox", { name }), text)
  await tick(1000)
}
/** What the page in the frame tells the admin. */
function say(frame: HTMLIFrameElement, data: unknown, { origin = SITE, source = frame.contentWindow }: { origin?: string; source?: unknown } = {}) {
  const event = new MessageEvent("message", { data, origin })
  Object.defineProperty(event, "source", { value: source })
  act(() => void window.dispatchEvent(event))
}
const ready = { type: "powcket:ready", loaded: false }
const spy = (frame: HTMLIFrameElement) => vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {})

it("shows the website in place of the details, and stays open after a reload", async () => {
  const { asked } = serve()
  const { user, view } = await open()
  expect(button()).toHaveAttribute("aria-pressed", "false")
  expect(asked).toEqual([])
  await user.click(button())
  expect(button()).toHaveAttribute("aria-pressed", "true")
  const frame = await findFrame()
  expect(frame).toHaveAttribute("src", `${SITE}/news/spring?powcket-preview=k1`)
  expect(frame).toHaveAttribute("title", "Preview of Spring opening")
  expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups")
  expect(asked).toEqual([{ type: "news", id: "n1" }])
  expect(within(await pane()).getByText("Shows all drafts, also of other entries.")).toBeVisible()
  expect(screen.queryByRole("complementary", { name: "Details" })).toBeNull()

  view.unmount()
  const again = await open()
  expect(await findFrame()).toBeInTheDocument()
  await again.user.click(within(await pane()).getByRole("button", { name: "Close preview" }))
  expect(button()).toHaveFocus()
  expect(screen.getByRole("complementary", { name: "Details" })).toBeVisible()
  again.view.unmount()
  await open()
  expect(button()).toHaveAttribute("aria-pressed", "false")
})

it("works when the browser keeps nothing", async () => {
  serve()
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  const { user } = await open()
  await user.click(button())
  expect(await findFrame()).toBeInTheDocument()
})

it("has no button for a type without a preview page", async () => {
  serve()
  await open("/admin/c/tags/n1")
  expect(screen.queryByRole("button", { name: "Preview" })).toBeNull()
})

it("waits for a new entry to be saved, and shows a singleton that never was", async () => {
  const { asked } = serve()
  const { user, router } = await open("/admin/c/news/new")
  await user.click(button())
  expect(await screen.findByText("The preview appears once this entry is saved.")).toBeVisible()
  expect(asked).toEqual([])
  await type(user, "Title", "New")
  expect(await findFrame()).toBeInTheDocument()
  expect(asked).toEqual([{ type: "news", id: "n2" }])
  await act(() => router.navigate({ to: "/s/$singleton", params: { singleton: "home" } }))
  await waitFor(() => expect(asked.at(-1)).toEqual({ type: "home" }))
})

it("tells a page that listens about a save, and loads the frame again for one that doesn't", async () => {
  serve()
  const { user } = await open()
  await user.click(button())
  const frame = await findFrame()
  const post = spy(frame)
  expect(screen.getByText(/^Stays empty\?/)).toBeVisible()
  say(frame, ready)
  expect(screen.queryByText(/^Stays empty\?/)).toBeNull()
  fireEvent.load(frame)
  await type(user, "Title", "!")
  expect(post).toHaveBeenCalledExactlyOnceWith({ type: "powcket:changed", key: "k2" }, SITE)
  expect(await findFrame()).toBe(frame)
  expect(frame).toHaveAttribute("src", `${SITE}/news/spring?powcket-preview=k1`)

  // It loaded again, and this time nothing on the page listens.
  fireEvent.load(frame)
  await type(user, "Title", "!")
  expect(post).toHaveBeenCalledOnce()
  expect(await findFrame()).not.toBe(frame)
  expect(await findFrame()).toHaveAttribute("src", `${SITE}/news/spring?powcket-preview=k3`)
})

it("a page that starts to listen after it loaded counts until the next page", async () => {
  serve()
  const { user } = await open()
  await user.click(button())
  const frame = await findFrame()
  const post = spy(frame)
  fireEvent.load(frame)
  say(frame, { ...ready, loaded: true })
  await type(user, "Title", "!")
  expect(post).toHaveBeenCalledOnce()
  fireEvent.load(frame) // such as a link to a page that doesn't listen
  await type(user, "Title", "!")
  expect(post).toHaveBeenCalledOnce()
  expect(await findFrame()).not.toBe(frame)
})

it("a save while the page loads again isn't missed", async () => {
  serve()
  const { user } = await open()
  await user.click(button())
  const frame = await findFrame()
  const post = spy(frame)
  say(frame, ready)
  fireEvent.load(frame)
  await type(user, "Title", "!")
  await type(user, "Title", "!")
  expect(post).toHaveBeenCalledTimes(2)
  say(frame, ready) // the page that loaded because of the first one
  expect(post).toHaveBeenCalledTimes(3)
  expect(post).toHaveBeenLastCalledWith({ type: "powcket:changed", key: "k3" }, SITE)
  fireEvent.load(frame)
  say(frame, ready)
  expect(post).toHaveBeenCalledTimes(3)
})

it("only listens to the page in the frame", async () => {
  serve()
  const { user } = await open()
  await user.click(button())
  const frame = await findFrame()
  const post = spy(frame)
  say(frame, ready, { origin: "https://evil.example" })
  say(frame, ready, { source: window })
  for (const data of [null, "powcket:ready", { type: "other" }]) say(frame, data)
  expect(screen.getByText(/^Stays empty\?/)).toBeVisible()
  await type(user, "Title", "!")
  expect(post).not.toHaveBeenCalled()
  expect(await findFrame()).not.toBe(frame)
})

it("goes to the new address when the slug changes", async () => {
  serve()
  const { user } = await open()
  await user.click(button())
  const frame = await findFrame()
  const post = spy(frame)
  say(frame, ready)
  await type(user, "Slug", "s")
  expect(post).not.toHaveBeenCalled()
  expect(await findFrame()).toHaveAttribute("src", `${SITE}/news/springs?powcket-preview=k2`)
})

it("asks for nothing while saving fails", async () => {
  const { asked } = serve({ save: () => ({ status: 409, error: { code: "stale", message: "x", version: 9 } }) })
  const { user } = await open()
  await user.click(button())
  const frame = await findFrame()
  await type(user, "Title", "!")
  expect(await screen.findByRole("button", { name: "Reload" })).toBeVisible()
  expect(asked).toHaveLength(1)
  expect(await findFrame()).toBe(frame)
})

it("gets a new key in time, without touching the page", async () => {
  let failing = false
  const { asked } = serve({ preview: (_entry, count) => (failing ? { status: 500, error: { code: "internal", message: "x" } } : { data: { url: `${SITE}/a?powcket-preview=k${count}` } }) })
  const { user } = await open()
  await user.click(button())
  const frame = await findFrame()
  const post = spy(frame)
  const link = () => screen.getByRole("link", { name: "Open in a new tab" })
  expect(link()).toHaveAttribute("href", `${SITE}/a?powcket-preview=k1`)
  expect(link()).toHaveAttribute("target", "_blank")
  expect(link()).toHaveAttribute("rel", "noreferrer")
  await tick(40 * MINUTE)
  expect(asked).toHaveLength(1)
  failing = true
  await tick(6 * MINUTE)
  expect(asked.length).toBeGreaterThan(1)
  expect(await findFrame()).toBe(frame) // a new key can wait
  failing = false
  await tick(2 * MINUTE)
  expect(link()).toHaveAttribute("href", `${SITE}/a?powcket-preview=k${asked.length}`)
  expect(frame).toHaveAttribute("src", `${SITE}/a?powcket-preview=k1`)
  expect(post).not.toHaveBeenCalled()
})

it("says what is missing", async () => {
  let answer: Reply = { data: { needs: "values", fields: ["slug"] } }
  serve({ preview: () => answer })
  const { user } = await open()
  await user.click(button())
  expect(await screen.findByText("Fill in Slug to see the preview.")).toBeVisible()
  answer = { data: { needs: "website" } }
  await type(user, "Title", "!")
  expect(await screen.findByRole("link", { name: "Set the website address" })).toHaveAttribute("href", "/admin/settings/preview")
  answer = { status: 500, error: { code: "internal", message: "Something broke" } }
  await type(user, "Title", "!")
  expect(within(await pane()).getByRole("alert")).toHaveTextContent("Something broke")
  answer = { data: { url: `${SITE}/a` } }
  await user.click(within(await pane()).getByRole("button", { name: "Try again" }))
  expect(await findFrame()).toBeInTheDocument()
})

it("tells editors that an owner has to set the website address", async () => {
  serve({ user: { ...owner, role: "editor" }, preview: () => ({ data: { needs: "website" } }) })
  const { user } = await open()
  await user.click(button())
  expect(await screen.findByText("An owner has to set the website address first.")).toBeVisible()
  expect(screen.queryByRole("link", { name: "Set the website address" })).toBeNull()
})

const blocked = (allowed: string) =>
  act(() => void document.dispatchEvent(Object.assign(new Event("securitypolicyviolation"), { effectiveDirective: "frame-src", originalPolicy: `default-src 'self'; frame-src ${allowed}; frame-ancestors 'none'` })))

it("asks to reload the admin when it was opened before the website address changed", async () => {
  serve()
  const { user } = await open()
  await user.click(button())
  await findFrame()
  blocked("https://old.example.com")
  expect(await screen.findByText("The website address changed. Reload this page to see the preview.")).toBeVisible()
  expect(within(await pane()).getByRole("button", { name: "Reload this page" })).toBeVisible()
})

it("says so when the website leads somewhere else, and can go back", async () => {
  serve()
  const { user } = await open()
  await user.click(button())
  await findFrame()
  blocked(SITE)
  expect(await screen.findByText(/^The website went to another address, which can't be shown here\./)).toBeVisible()
  await user.click(within(await pane()).getByRole("button", { name: "Show the preview again" }))
  expect(await findFrame()).toHaveAttribute("src", `${SITE}/news/spring?powcket-preview=k2`)
})

it("Reload loads the entry's page again, and Phone makes it narrow", async () => {
  serve()
  const { user } = await open()
  await user.click(button())
  const frame = await findFrame()
  const widths = within(screen.getByRole("radiogroup", { name: "Width" }))
  expect(widths.getByRole("radio", { name: "Desktop" })).toBeChecked()
  expect(frame.style.width).toBe("100%")
  await user.click(widths.getByRole("radio", { name: "Phone" }))
  expect(frame.style.width).toBe("390px")
  expect(await findFrame()).toBe(frame) // the page stays as it is
  await user.click(screen.getByRole("button", { name: "Reload preview" }))
  await waitFor(() => expect(screen.getByTitle("Preview of Spring opening")).not.toBe(frame))
  expect(await findFrame()).toHaveAttribute("src", `${SITE}/news/spring?powcket-preview=k2`)
})

it("opens a tab in a window too narrow for both, with what was just typed", async () => {
  windowIs("narrow")
  const { asked } = serve()
  const tab = { opener: window as unknown, location: { replace: vi.fn() }, close: vi.fn() }
  const openTab = vi.fn(() => tab)
  vi.stubGlobal("open", openTab)
  const { user } = await open()
  expect(button()).not.toHaveAttribute("aria-pressed")
  await user.type(screen.getByRole("textbox", { name: "Slug" }), "s")
  await user.click(button())
  expect(openTab).toHaveBeenCalledExactlyOnceWith("", "_blank")
  expect(tab.opener).toBeNull()
  await waitFor(() => expect(tab.location.replace).toHaveBeenCalledExactlyOnceWith(`${SITE}/news/springs?powcket-preview=k1`))
  expect(asked).toHaveLength(1)
  expect(screen.queryByTitle(/^Preview of/)).toBeNull()
  expect(screen.getByRole("complementary", { name: "Details" })).toBeVisible()
})

it("closes that tab and says why when there is nothing to show", async () => {
  windowIs("narrow")
  serve({ preview: () => ({ data: { needs: "values", fields: ["slug"] } }) })
  const tab = { opener: null, location: { replace: vi.fn() }, close: vi.fn() }
  vi.stubGlobal("open", () => tab)
  const { user } = await open()
  await user.click(button())
  expect(await screen.findByText("Fill in Slug to see the preview.")).toBeVisible()
  expect(tab.close).toHaveBeenCalledOnce()
  expect(tab.location.replace).not.toHaveBeenCalled()
})
