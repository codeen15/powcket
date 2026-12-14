import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

async function open(url: string | null, put?: () => ReturnType<Extract<Handler, Function>> | undefined, user: object = owner) {
  const bodies: unknown[] = []
  mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user } },
    "GET /api/schema": { data: { collections: { posts: { fields: {} } } } },
    "POST /api/content/posts/query": { data: [] },
    "POST /api/content/posts/query/count": { data: 0 },
    "GET /api/settings/preview": () => ({ data: { url } }),
    "PUT /api/settings/preview": ({ body }) => {
      bodies.push(body)
      const refused = put?.()
      if (refused) return refused
      url = body.url && new URL(body.url).origin // as the server tidies it
      return { data: { url } }
    },
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: ["/admin/settings/preview"] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { router, bodies, user: userEvent.setup() }
}
const box = () => screen.findByRole("textbox", { name: "Website address" })
const save = () => screen.getByRole("button", { name: "Save" })

test("shows the address, and saving says where entries open", async () => {
  const { bodies, user } = await open("https://old.example.com")
  expect(await box()).toHaveValue("https://old.example.com")
  expect(await box()).toHaveAccessibleDescription(/^Where your website runs\./)
  expect(within(screen.getByRole("navigation", { name: "Settings" })).getByRole("link", { name: "Preview" })).toHaveAttribute("aria-current", "page")
  await user.clear(await box())
  await user.type(await box(), " https://www.example.com/ ")
  await user.click(save())
  expect(await screen.findByText("Saved. Preview opens entries at https://www.example.com.")).toBeVisible()
  expect(await box()).toHaveValue("https://www.example.com")
  expect(bodies).toEqual([{ url: "https://www.example.com/" }])
  await user.type(await box(), "x")
  expect(screen.queryByText(/^Saved/)).toBeNull()
})

test("an empty box takes the address away", async () => {
  const { bodies, user } = await open("https://old.example.com")
  await user.clear(await box())
  await user.click(save())
  expect(await screen.findByText("Saved. Without an address, only entries with a complete address can be previewed.")).toBeVisible()
  expect(bodies).toEqual([{ url: null }])
})

test("a refused address, and a server that fails, say why", async () => {
  const message = "must look like https://www.example.com, without a path"
  const answers = [
    { status: 422, error: { code: "invalid", message: "x", issues: [{ path: "url", message }] } },
    { status: 500, error: { code: "internal", message: "Something broke" } },
  ]
  const { user } = await open(null, () => answers.shift())
  await user.type(await box(), "www.example.com")
  await user.click(save())
  await waitFor(async () => expect(await box()).toBeInvalid())
  expect(screen.getByText(message)).toBeVisible()
  await user.click(save())
  expect(await screen.findByRole("alert")).toBeVisible()
  expect(screen.queryByText(message)).toBeNull()
})

test("editors can't open it", async () => {
  const { router } = await open(null, undefined, { ...owner, role: "editor" })
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/posts"))
})
