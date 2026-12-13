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
  const queryClient = router.options.context.queryClient
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return router
}

const signedOut = { "GET /api/auth": { data: { needsSetup: false, user: null } } }

async function fill(email: string, password: string) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Email"), email)
  await user.type(screen.getByLabelText("Password"), password)
  await user.click(screen.getByRole("button", { name: "Log in" }))
}

it("sends a visitor without a session to the login page and remembers where they were going", async () => {
  mockFetch(signedOut)
  const router = await open("/admin/c/posts")
  expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument()
  expect(router.history.location.pathname).toBe("/admin/login")
  expect(router.history.location.search).toBe("?next=%2Fadmin%2Fc%2Fposts")
})

it("shows the server's answer when the email or the password is wrong", async () => {
  mockFetch({
    ...signedOut,
    "POST /api/auth/login": {
      status: 401,
      error: { code: "unauthorized", message: "The email or the password is wrong", issues: [] },
    },
  })
  await open("/admin/login")
  await fill("ada@example.com", "nope")
  expect(await screen.findByRole("alert")).toHaveTextContent("The email or the password is wrong")
  expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com")
})

it("shows the rate-limit message as given", async () => {
  const message = "Too many tries. Wait 15 minutes, then try again."
  mockFetch({ ...signedOut, "POST /api/auth/login": { status: 429, error: { code: "rate_limited", message, issues: [] } } })
  await open("/admin/login")
  await fill("ada@example.com", "nope")
  expect(await screen.findByRole("alert")).toHaveTextContent(message)
})

it("sends the email and password, then lands on the first collection", async () => {
  const mock = mockFetch({
    ...signedOut,
    "POST /api/auth/login": { status: 200, data: owner },
    "GET /api/schema": { data: schema },
  })
  const router = await open("/admin/login")
  await fill("ada@example.com", "a long password")
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/posts"))
  const login = mock.mock.calls.find(([url]) => url === "/api/auth/login")
  expect(JSON.parse((login?.[1] as RequestInit).body as string)).toEqual({ email: "ada@example.com", password: "a long password" })
})

it("goes to next after logging in, only when it is inside the admin", async () => {
  mockFetch({ ...signedOut, "POST /api/auth/login": { data: owner }, "GET /api/schema": { data: schema } })
  const router = await open("/admin/login?next=%2Fadmin%2Fc%2Fpages")
  await fill("ada@example.com", "a long password")
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/pages"))
})

it("ignores a next that leaves the admin", async () => {
  mockFetch({ ...signedOut, "POST /api/auth/login": { data: owner }, "GET /api/schema": { data: schema } })
  const router = await open("/admin/login?next=https%3A%2F%2Fevil.example%2F")
  await fill("ada@example.com", "a long password")
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/posts"))
  expect(router.history.location.href).not.toContain("evil")
})

it("tells a server with no owner to join", async () => {
  mockFetch({ "GET /api/auth": { data: { needsSetup: true, user: null } } })
  await open("/admin/login")
  const notice = await screen.findByText(
    (_, element) =>
      element?.tagName === "P" &&
      element.textContent === "This server has no owner yet. Find the setup code in the terminal where powcket is running, then join.",
  )
  expect(notice).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "join" })).toHaveAttribute("href", "/admin/join")
})

it("moves a logged-in visitor away from the login page", async () => {
  mockFetch({ "GET /api/auth": { data: { needsSetup: false, user: owner } }, "GET /api/schema": { data: schema } })
  const router = await open("/admin/login")
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/posts"))
})

it("goes to the first singleton when there are no collections", async () => {
  mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": { data: { collections: {}, singletons: { site: { fields: {} } } } },
  })
  const router = await open("/admin/")
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/s/site"))
})
