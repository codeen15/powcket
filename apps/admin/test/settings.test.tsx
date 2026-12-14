import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { createInvite, createToken, listInvites, listTokens, removeInvite, removeToken } from "../src/api/settings.ts"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const editor = { ...owner, id: "u2", name: "Eli", email: "eli@example.com", role: "editor", createdAt: "2026-02-03T00:00:00.000Z" }
const schema = { collections: { posts: { fields: { title: { type: "text" } } } } }
const signedIn = (user = owner) => ({
  "GET /api/auth": { data: { needsSetup: false, user } },
  "GET /api/schema": { data: schema },
})
const team = { "GET /api/users": { data: [owner, editor] } }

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

const settingsNav = async () => within(await screen.findByRole("navigation", { name: "Settings" }))

it("editors see only their account", async () => {
  mockFetch(signedIn(editor))
  const router = await open("/admin/settings")
  expect(await screen.findByRole("heading", { name: "Your account" })).toBeInTheDocument()
  expect(router.history.location.pathname).toBe("/admin/settings/account")
  const nav = await settingsNav()
  expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual(["Your account"])
  await router.navigate({ to: "/settings/team" })
  await waitFor(() => expect(router.history.location.pathname).toBe("/admin/c/posts"))
})

it("owners land on the team", async () => {
  mockFetch({ ...signedIn(), ...team })
  const router = await open("/admin/settings")
  expect(await screen.findByRole("heading", { name: "Team" })).toBeInTheDocument()
  expect(router.history.location.pathname).toBe("/admin/settings/team")
  const nav = await settingsNav()
  expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual(["Your account", "Team", "Invites", "Tokens", "Files", "Preview", "Webhooks"])
  expect(nav.getByRole("link", { name: "Team" })).toHaveAttribute("aria-current", "page")
  const table = await screen.findByRole("table")
  expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Name", "Email", "Role", "Joined", "Actions"])
  expect(within(table).getByText("eli@example.com")).toBeInTheDocument()
})

it("puts Settings in the sidebar for everyone", async () => {
  mockFetch(signedIn(editor))
  await open("/admin/c/posts")
  const main = within(await screen.findByRole("navigation", { name: "Main" }))
  expect(main.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/admin/settings")
})

it("changing a role saves it", async () => {
  let people = [owner, editor]
  const mock = mockFetch({
    ...signedIn(),
    "GET /api/users": () => ({ data: people }),
    "PATCH /api/users/u2": ({ body }) => {
      people = [owner, { ...editor, role: body.role }]
      return { data: people[1] }
    },
  })
  await open("/admin/settings/team")
  const user = userEvent.setup()
  const role = await screen.findByRole("combobox", { name: "Role for Eli" })
  expect(role).toHaveValue("editor")
  await user.selectOptions(role, "owner")
  await waitFor(() => expect(mock).toHaveBeenCalledWith("/api/users/u2", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ role: "owner" }) })))
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Role for Eli" })).toHaveValue("owner"))
})

it("shows the server's message when a role can't change", async () => {
  mockFetch({
    ...signedIn(),
    "GET /api/users": { data: [owner, { ...editor, role: "owner" }] },
    "PATCH /api/users/u2": { status: 409, error: { code: "conflict", message: "There has to be at least one owner" } },
  })
  await open("/admin/settings/team")
  const user = userEvent.setup()
  await user.selectOptions(await screen.findByRole("combobox", { name: "Role for Eli" }), "editor")
  expect(await screen.findByRole("alert")).toHaveTextContent("There has to be at least one owner")
  expect(screen.getByRole("combobox", { name: "Role for Eli" })).toHaveValue("owner")
})

it("removing asks with the person's name", async () => {
  let people = [owner, editor]
  const mock = mockFetch({
    ...signedIn(),
    "GET /api/users": () => ({ data: people }),
    "DELETE /api/users/u2": () => {
      people = [owner]
      return { data: null }
    },
  })
  await open("/admin/settings/team")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: "Remove Eli" }))
  const dialog = await screen.findByRole("dialog")
  expect(dialog).toHaveTextContent("Remove Eli? They can no longer log in. Their saved work stays.")
  expect(mock).not.toHaveBeenCalledWith("/api/users/u2", expect.anything())
  await user.click(within(dialog).getByRole("button", { name: "Remove" }))
  await waitFor(() => expect(screen.queryByText("eli@example.com")).toBeNull())
  expect(mock).toHaveBeenCalledWith("/api/users/u2", expect.objectContaining({ method: "DELETE" }))
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("a second press while removing sends nothing more", async () => {
  let finish = () => {}
  const deletes = vi.fn()
  const reply = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const key = `${init.method ?? "GET"} ${String(input)}`
      if (key === "GET /api/auth") return reply({ needsSetup: false, user: owner })
      if (key === "GET /api/schema") return reply(schema)
      if (key === "GET /api/users") return reply([owner, editor])
      if (key === "DELETE /api/users/u2") {
        deletes()
        await new Promise<void>((resolve) => (finish = resolve))
        return reply(null)
      }
      throw new Error(`Unexpected request: ${key}`)
    }),
  )
  await open("/admin/settings/team")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: "Remove Eli" }))
  const remove = within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" })
  await user.click(remove)
  await waitFor(() => expect(remove).toBeDisabled())
  await user.click(remove)
  finish()
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(deletes).toHaveBeenCalledTimes(1)
})

it("shows why a person can't be removed", async () => {
  mockFetch({
    ...signedIn(),
    ...team,
    "DELETE /api/users/u2": { status: 409, error: { code: "conflict", message: "There has to be at least one owner" } },
  })
  await open("/admin/settings/team")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: "Remove Eli" }))
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("There has to be at least one owner")
  expect(screen.getByText("eli@example.com")).toBeInTheDocument()
})

it("your own row can't be changed", async () => {
  mockFetch({ ...signedIn(), ...team })
  await open("/admin/settings/team")
  const row = (await screen.findByText("ada@example.com")).closest("tr")!
  expect(within(row).getByText("You")).toBeInTheDocument()
  expect(within(row).queryByRole("combobox")).toBeNull()
  expect(within(row).queryByRole("button")).toBeNull()
  expect(screen.getByRole("combobox", { name: "Role for Eli" })).toBeInTheDocument()
})

it("saves a new name and updates what the sidebar shows", async () => {
  let name = "Ada"
  const mock = mockFetch({
    ...signedIn(),
    "GET /api/auth": () => ({ data: { needsSetup: false, user: { ...owner, name } } }),
    "PATCH /api/auth/me": ({ body }) => {
      name = body.name
      return { data: { ...owner, name } }
    },
  })
  await open("/admin/settings/account")
  const user = userEvent.setup()
  const field = await screen.findByLabelText("Name")
  expect(field).toHaveValue("Ada")
  await user.clear(field)
  await user.type(field, "Ada Lovelace")
  await user.click(screen.getByRole("button", { name: "Save name" }))
  expect(await screen.findByText("Saved")).toBeInTheDocument()
  expect(mock).toHaveBeenCalledWith("/api/auth/me", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ name: "Ada Lovelace" }) }))
  expect(await screen.findByRole("button", { name: /Ada Lovelace/ })).toBeInTheDocument()
})

it("changes the password and clears the fields", async () => {
  const mock = mockFetch({ ...signedIn(), "PATCH /api/auth/me": { data: owner } })
  await open("/admin/settings/account")
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Current password"), "the old password")
  await user.type(screen.getByLabelText("New password"), "a brand new password")
  await user.type(screen.getByLabelText("New password again"), "a brand new password")
  await user.click(screen.getByRole("button", { name: "Change password" }))
  expect(await screen.findByText("Password changed")).toBeInTheDocument()
  expect(mock).toHaveBeenCalledWith(
    "/api/auth/me",
    expect.objectContaining({ body: JSON.stringify({ password: "a brand new password", currentPassword: "the old password" }) }),
  )
  expect(screen.getByLabelText("Current password")).toHaveValue("")
  expect(screen.getByLabelText("New password")).toHaveValue("")
})

it("account status messages are spoken from regions already on the page, and go once the person types again", async () => {
  mockFetch({ ...signedIn(), "PATCH /api/auth/me": { data: owner } })
  await open("/admin/settings/account")
  const user = userEvent.setup()
  const field = await screen.findByLabelText("Name")
  const statusBy = (key: string) => within(screen.getByRole("button", { name: key }).parentElement!).getByRole("status")
  const nameStatus = statusBy("Save name")
  const passwordStatus = statusBy("Change password")
  expect(nameStatus).toHaveTextContent("")
  expect(passwordStatus).toHaveTextContent("")

  await user.click(screen.getByRole("button", { name: "Save name" }))
  await waitFor(() => expect(nameStatus).toHaveTextContent("Saved"))
  await user.type(field, "!")
  expect(nameStatus).toHaveTextContent("")
  expect(statusBy("Save name")).toBe(nameStatus)

  await user.type(screen.getByLabelText("Current password"), "the old password")
  await user.type(screen.getByLabelText("New password"), "a brand new password")
  await user.type(screen.getByLabelText("New password again"), "a brand new password")
  await user.click(screen.getByRole("button", { name: "Change password" }))
  await waitFor(() => expect(passwordStatus).toHaveTextContent("Password changed"))
  await user.type(screen.getByLabelText("Current password"), "x")
  expect(passwordStatus).toHaveTextContent("")
  expect(statusBy("Change password")).toBe(passwordStatus)
})

it("password change checks the two new passwords match", async () => {
  const mock = mockFetch(signedIn())
  await open("/admin/settings/account")
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Current password"), "the old password")
  await user.type(screen.getByLabelText("New password"), "a brand new password")
  await user.type(screen.getByLabelText("New password again"), "a brand new passwoRD")
  await user.click(screen.getByRole("button", { name: "Change password" }))
  expect(await screen.findByText("The two passwords don't match")).toBeInTheDocument()
  expect(screen.getByLabelText("New password again")).toBeInvalid()
  expect(mock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PATCH")).toBe(false)
})

it("a wrong current password shows under that input", async () => {
  mockFetch({
    ...signedIn(),
    "PATCH /api/auth/me": {
      status: 422,
      error: { code: "invalid", message: "Check the form", issues: [{ path: "currentPassword", message: "isn't your current password" }] },
    },
  })
  await open("/admin/settings/account")
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText("Current password"), "wrong")
  await user.type(screen.getByLabelText("New password"), "a brand new password")
  await user.type(screen.getByLabelText("New password again"), "a brand new password")
  await user.click(screen.getByRole("button", { name: "Change password" }))
  expect(await screen.findByText("isn't your current password")).toBeInTheDocument()
  expect(screen.getByLabelText("Current password")).toBeInvalid()
  expect(screen.getByLabelText("Current password")).toHaveAccessibleDescription(/isn't your current password/)
  expect(screen.queryByText("Password changed")).toBeNull()
})

it("sends the invite and token requests in the shapes the server takes", async () => {
  const invite = { id: "i1", role: "editor", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-08T00:00:00.000Z" }
  const token = { id: "t1", name: "Site", scope: "read", ending: "ab12", createdAt: "2026-01-01T00:00:00.000Z", lastUsedAt: null }
  const mock = mockFetch({
    "GET /api/invites": { data: [invite] },
    "POST /api/invites": { status: 201, data: { invite, code: "abc-123" } },
    "DELETE /api/invites/i1": { data: null },
    "GET /api/tokens": { data: [token] },
    "POST /api/tokens": { status: 201, data: { token, secret: "pk_secret" } },
    "DELETE /api/tokens/t1": { data: null },
  })
  expect(await listInvites()).toEqual([invite])
  expect(await createInvite("editor")).toEqual({ invite, code: "abc-123" })
  await removeInvite("i1")
  expect(await listTokens()).toEqual([token])
  expect(await createToken({ name: "Site", scope: "read" })).toEqual({ token, secret: "pk_secret" })
  await removeToken("t1")
  const sent = mock.mock.calls.map(([url, init]) => [(init as RequestInit).method, url, (init as RequestInit).body])
  expect(sent).toEqual([
    ["GET", "/api/invites", undefined],
    ["POST", "/api/invites", JSON.stringify({ role: "editor" })],
    ["DELETE", "/api/invites/i1", "{}"],
    ["GET", "/api/tokens", undefined],
    ["POST", "/api/tokens", JSON.stringify({ name: "Site", scope: "read" })],
    ["DELETE", "/api/tokens/t1", "{}"],
  ])
})
