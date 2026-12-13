import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner, schema } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

async function open(url: string) {
  const router = createAppRouter(new QueryClient({ defaultOptions: { queries: { retry: false } } }), createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={router.options.context.queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return router
}

it("sends a server with no owner and a code to the join page", async () => {
  mockFetch({ "GET /api/auth": { data: { needsSetup: true, user: null } } })
  const router = await open("/admin/c/posts?code=abc-123")
  expect(await screen.findByRole("heading", { name: "Join" })).toBeInTheDocument()
  expect(router.history.location.pathname).toBe("/admin/join")
  expect(screen.getByLabelText("Code")).toHaveValue("abc-123")
})

it("fills the code from the address, submits all four fields and lands on the first collection", async () => {
  const mock = mockFetch({
    "GET /api/auth": { data: { needsSetup: true, user: null } },
    "POST /api/auth/join": { status: 201, data: owner },
    "GET /api/schema": { data: schema },
  })
  const router = await open("/admin/join?code=abc-123")
  expect(await screen.findByLabelText("Code")).toHaveValue("abc-123")
  const user = userEvent.setup()
  await user.type(screen.getByLabelText("Email"), "ada@example.com")
  await user.type(screen.getByLabelText("Name"), "Ada")
  await user.type(screen.getByLabelText("Password"), "a long password")
  await user.click(screen.getByRole("button", { name: "Join" }))
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/posts"))
  const join = mock.mock.calls.find(([url]) => url === "/api/auth/join")
  expect(JSON.parse((join?.[1] as RequestInit).body as string)).toEqual({
    code: "abc-123",
    email: "ada@example.com",
    name: "Ada",
    password: "a long password",
  })
})

it("shows what the server refused, next to the field", async () => {
  mockFetch({
    "GET /api/auth": { data: { needsSetup: true, user: null } },
    "POST /api/auth/join": {
      status: 422,
      error: { code: "invalid", message: "Check the form", issues: [{ path: "password", message: "must be at least 12 characters" }] },
    },
  })
  await open("/admin/join?code=abc-123")
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Email"), "ada@example.com")
  await user.type(screen.getByLabelText("Name"), "Ada")
  await user.type(screen.getByLabelText("Password"), "short")
  await user.click(screen.getByRole("button", { name: "Join" }))
  expect(await screen.findByText("must be at least 12 characters")).toBeInTheDocument()
  expect(screen.getByLabelText("Password")).toBeInvalid()
  expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(/must be at least 12 characters/)
  expect(screen.getByRole("alert")).toHaveTextContent("Check the form")
})
