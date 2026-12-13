import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, type Handler } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const disk = { label: "/srv/powcket/files", problem: null as string | null }
type State = { url: string | null; storage?: typeof disk }

async function open({ url, storage = disk }: State, put?: (body: { url: string | null; force?: boolean }) => ReturnType<Extract<Handler, Function>> | undefined, user: object = owner) {
  const answer = (url: string | null) => ({ data: { url, defaultUrl: "https://cms.example.com", storage } })
  const bodies: unknown[] = []
  mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user } },
    "GET /api/schema": { data: { collections: { posts: { fields: {} } } } },
    "GET /api/settings/files": () => answer(url),
    "PUT /api/settings/files": ({ body }) => {
      bodies.push(body)
      const refused = put?.(body)
      if (refused) return refused
      url = body.url && new URL(body.url).origin // as the server tidies it
      return answer(url)
    },
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: ["/admin/settings/files"] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { router, bodies, user: userEvent.setup() }
}
const box = () => screen.findByRole("textbox", { name: "Files domain" })
const save = () => screen.getByRole("button", { name: "Check and save" })
const unreachable = { status: 409, error: { code: "unreachable_domain", message: "powcket didn't answer at this address" } }

test("shows the domain, the default address and where files are stored", async () => {
  await open({ url: "https://assets.example.com" })
  expect(await box()).toHaveValue("https://assets.example.com")
  expect(screen.getByText(/Leave it empty to use https:\/\/cms\.example\.com\./)).toBeVisible()
  expect(screen.getByText("/srv/powcket/files")).toBeVisible()
  expect(within(screen.getByRole("navigation", { name: "Settings" })).getByRole("link", { name: "Files" })).toHaveAttribute("aria-current", "page")
})

test("Check and save saves, and says the new address is in use", async () => {
  const { bodies, user } = await open({ url: null })
  await user.type(await box(), "https://assets.example.com/")
  await user.click(save())
  expect(await screen.findByText(/^Saved\. New links use https:\/\/assets\.example\.com\. /)).toBeVisible()
  expect(bodies).toEqual([{ url: "https://assets.example.com/" }])
  await user.type(await box(), "x")
  expect(screen.queryByText(/^Saved/)).toBeNull()
})

test("a domain that can't be checked offers Save anyway, which sends force", async () => {
  const { bodies, user } = await open({ url: null }, (body) => (body.force ? undefined : unreachable))
  await user.type(await box(), "https://assets.example.com")
  await user.click(save())
  expect(await screen.findByText(/^powcket didn't answer at this address\. Check the domain's DNS and proxy\./)).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Save anyway" }))
  expect(await screen.findByText(/^Saved\. New links use https:\/\/assets\.example\.com\. /)).toBeVisible()
  expect(bodies).toEqual([{ url: "https://assets.example.com" }, { url: "https://assets.example.com", force: true }])
  expect(save()).toHaveFocus()
  expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull()
})

test("changing the text after a failed check takes Save anyway away", async () => {
  const { user } = await open({ url: null }, () => unreachable)
  await user.type(await box(), "https://assets.example.com")
  await user.click(save())
  expect(await screen.findByRole("button", { name: "Save anyway" })).toBeVisible()
  await user.type(await box(), "x")
  expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull()
})

test("an empty field saves null", async () => {
  const { bodies, user } = await open({ url: "https://assets.example.com" })
  await user.clear(await box())
  await user.click(save())
  expect(await screen.findByText(/^Saved\. New links use https:\/\/cms\.example\.com\. /)).toBeVisible()
  expect(bodies).toEqual([{ url: null }])
})

test("a refused address, and a server that fails, say why", async () => {
  const answers = [
    { status: 422, error: { code: "invalid", message: "x", issues: [{ path: "url", message: "must look like https://assets.example.com, without a path" }] } },
    { status: 500, error: { code: "internal", message: "Something broke" } },
  ]
  const { user } = await open({ url: null }, () => answers.shift())
  await user.type(await box(), "http://assets.example.com")
  await user.click(save())
  await waitFor(async () => expect(await box()).toBeInvalid())
  expect(screen.getByText("must look like https://assets.example.com, without a path")).toBeVisible()
  await user.click(save())
  expect(await screen.findByText("Something broke")).toBeVisible()
})

test("a storage problem is shown", async () => {
  await open({ url: null, storage: { label: "s3://files", problem: "Access denied" } })
  expect(await screen.findByText("Files can't be stored: Access denied")).toBeVisible()
})

test("editors are sent away", async () => {
  const { router } = await open({ url: null }, undefined, { ...owner, role: "editor" })
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/posts"))
})
