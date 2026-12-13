import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { formatDay } from "../src/format/updated.ts"
import { createAppRouter } from "../src/router.ts"
import { mockFetch, owner } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const schema = { collections: { posts: { fields: { title: { type: "text" } } } } }
const signedIn = {
  "GET /api/auth": { data: { needsSetup: false, user: owner } },
  "GET /api/schema": { data: schema },
}
const invite = { id: "i1", role: "editor", createdAt: "2026-12-01T12:00:00.000Z", expiresAt: "2026-12-20T12:00:00.000Z" }
const link = "https://cms.example.com/admin/join?code=ABCDE-FGHIJ"
const token = { id: "t1", name: "Website", scope: "read", ending: "ab12", createdAt: "2026-12-02T12:00:00.000Z", lastUsedAt: null }
const used = { ...token, id: "t2", name: "Previews", scope: "drafts", ending: "cd34", lastUsedAt: "2026-12-10T12:00:00.000Z" }

async function open(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { router, queryClient }
}

/** True while any mutation in the cache still holds `secret` in its result. */
const cacheHolds = (queryClient: QueryClient, secret: string) =>
  queryClient
    .getMutationCache()
    .getAll()
    .some((mutation) => JSON.stringify(mutation.state.data ?? null).includes(secret))

/** user-event puts its own clipboard on `navigator`, so a test sets what it needs after `setup()`. */
const withClipboard = (clipboard: unknown) => Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true })

it("inviting shows the link once with its expiry", async () => {
  let open_ = [] as (typeof invite)[]
  const mock = mockFetch({
    ...signedIn,
    "GET /api/invites": () => ({ data: open_ }),
    "POST /api/invites": ({ body }) => {
      open_ = [{ ...invite, role: body.role }]
      return { status: 201, data: { invite: open_[0], code: "ABCDE-FGHIJ", link } }
    },
  })
  await open("/admin/settings/invites")
  const user = userEvent.setup()
  expect(await screen.findByText("No open invites.")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Invite someone" }))
  await user.selectOptions(screen.getByRole("combobox", { name: "Role" }), "owner")
  await user.click(screen.getByRole("button", { name: "Create invite" }))
  const box = await screen.findByRole("textbox", { name: "Invite link" })
  expect(box).toHaveValue(link)
  expect(box).toHaveAttribute("readonly")
  expect(mock).toHaveBeenCalledWith("/api/invites", expect.objectContaining({ method: "POST", body: JSON.stringify({ role: "owner" }) }))
  expect(
    screen.getByText(`Send this link to the person you're inviting. It works once and expires on ${formatDay(invite.expiresAt)}. It can't be shown again.`),
  ).toBeInTheDocument()
  // The list behind it now has the invite, and the link is gone for good once it is dismissed.
  expect(await screen.findByRole("button", { name: /^Revoke owner invite/  })).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Done" }))
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(screen.queryByText(link)).toBeNull()
})

it("lists open invites with their role, creation and expiry", async () => {
  mockFetch({ ...signedIn, "GET /api/invites": { data: [invite] } })
  await open("/admin/settings/invites")
  const table = await screen.findByRole("table")
  expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Role", "Created", "Expires", "Actions"])
  const row = within(table).getAllByRole("row")[1]!
  expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Editor", formatDay(invite.createdAt), formatDay(invite.expiresAt), "Revoke"])
})

it("copy puts the link on the clipboard", async () => {
  mockFetch({ ...signedIn, "GET /api/invites": { data: [] }, "POST /api/invites": { status: 201, data: { invite, code: "ABCDE-FGHIJ", link } } })
  await open("/admin/settings/invites")
  const user = userEvent.setup()
  const writeText = vi.fn(async () => {})
  withClipboard({ writeText })
  await user.click(await screen.findByRole("button", { name: "Invite someone" }))
  await user.click(screen.getByRole("button", { name: "Create invite" }))
  await screen.findByRole("textbox", { name: "Invite link" })
  expect(screen.getByRole("status")).toBeEmptyDOMElement()
  await user.click(screen.getByRole("button", { name: "Copy" }))
  expect(writeText).toHaveBeenCalledWith(link)
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copied"))
})

for (const [name, clipboard] of [
  ["there is no clipboard", undefined],
  ["the clipboard refuses", { writeText: vi.fn(async () => Promise.reject(new DOMException("denied", "NotAllowedError"))) }],
] as const)
  it(`selects the link and says how to copy it when ${name}`, async () => {
    mockFetch({ ...signedIn, "GET /api/invites": { data: [] }, "POST /api/invites": { status: 201, data: { invite, code: "ABCDE-FGHIJ", link } } })
    await open("/admin/settings/invites")
    const user = userEvent.setup()
    withClipboard(clipboard)
    await user.click(await screen.findByRole("button", { name: "Invite someone" }))
    await user.click(screen.getByRole("button", { name: "Create invite" }))
    const box = (await screen.findByRole("textbox", { name: "Invite link" })) as HTMLInputElement
    await user.click(screen.getByRole("button", { name: "Copy" }))
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/^Press (Ctrl\+C|⌘C) to copy$/))
    expect(box).toHaveFocus()
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, link.length])
  })

it("revoking asks first", async () => {
  let open_ = [invite]
  const mock = mockFetch({
    ...signedIn,
    "GET /api/invites": () => ({ data: open_ }),
    "DELETE /api/invites/i1": () => {
      open_ = []
      return { data: null }
    },
  })
  await open("/admin/settings/invites")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: /^Revoke editor invite/  }))
  const dialog = await screen.findByRole("dialog")
  expect(dialog).toHaveTextContent("Revoke this editor invite? The link stops working.")
  expect(mock).not.toHaveBeenCalledWith("/api/invites/i1", expect.anything())
  await user.click(within(dialog).getByRole("button", { name: "Revoke" }))
  expect(await screen.findByText("No open invites.")).toBeInTheDocument()
  expect(mock).toHaveBeenCalledWith("/api/invites/i1", expect.objectContaining({ method: "DELETE" }))
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("cancelling a revoke keeps the invite", async () => {
  const mock = mockFetch({ ...signedIn, "GET /api/invites": { data: [invite] } })
  await open("/admin/settings/invites")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: /^Revoke editor invite/  }))
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.getByRole("button", { name: /^Revoke editor invite/  })).toBeInTheDocument()
  expect(mock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "DELETE")).toBe(false)
})

it("a second press while revoking sends nothing more", async () => {
  let finish = () => {}
  const deletes = vi.fn()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const key = `${init.method ?? "GET"} ${String(input)}`
      const reply = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } })
      if (key === "GET /api/auth") return reply({ needsSetup: false, user: owner })
      if (key === "GET /api/schema") return reply(schema)
      if (key === "GET /api/invites") return reply([invite])
      if (key === "DELETE /api/invites/i1") {
        deletes()
        await new Promise<void>((resolve) => (finish = resolve))
        return reply(null)
      }
      throw new Error(`Unexpected request: ${key}`)
    }),
  )
  await open("/admin/settings/invites")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: /^Revoke editor invite/  }))
  const revoke = within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke" })
  await user.click(revoke)
  await waitFor(() => expect(revoke).toBeDisabled())
  await user.click(revoke)
  finish()
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(deletes).toHaveBeenCalledTimes(1)
})

it("says when the server can't be reached", async () => {
  mockFetch({ ...signedIn, "GET /api/invites": { data: [invite] } }) // The DELETE has no answer, so fetch fails.
  await open("/admin/settings/invites")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: /^Revoke editor invite/  }))
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the server. Check the connection, then try again.")
  expect(screen.getByRole("button", { name: /^Revoke editor invite/  })).toBeInTheDocument()
})

it("a new token shows its secret once", async () => {
  let all = [] as (typeof token)[]
  const mock = mockFetch({
    ...signedIn,
    "GET /api/tokens": () => ({ data: all }),
    "POST /api/tokens": ({ body }) => {
      all = [{ ...token, name: body.name, scope: body.scope }]
      return { status: 201, data: { token: all[0], secret: "pk_live_secret_ab12" } }
    },
  })
  await open("/admin/settings/tokens")
  const user = userEvent.setup()
  expect(await screen.findByText("No tokens yet.")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "New token" }))
  await user.type(screen.getByLabelText("Name"), "Previews")
  await user.click(screen.getByRole("radio", { name: /^Drafts/ }))
  await user.click(screen.getByRole("button", { name: "Create token" }))
  expect(mock).toHaveBeenCalledWith("/api/tokens", expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "Previews", scope: "drafts" }) }))
  const box = await screen.findByRole("textbox", { name: "Token" })
  expect(box).toHaveValue("pk_live_secret_ab12")
  expect(screen.getByText("Copy this token into the place that uses it. It can't be shown again.")).toBeInTheDocument()
  expect(await screen.findByText("…ab12")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Done" }))
  expect(screen.queryByDisplayValue("pk_live_secret_ab12")).toBeNull()
  expect(screen.queryByText("pk_live_secret_ab12")).toBeNull()
})

it("asks for a name when making a token", async () => {
  mockFetch({
    ...signedIn,
    "GET /api/tokens": { data: [] },
    "POST /api/tokens": { status: 422, error: { code: "invalid", message: "Check the form", issues: [{ path: "name", message: "can't be empty" }] } },
  })
  await open("/admin/settings/tokens")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: "New token" }))
  await user.click(screen.getByRole("button", { name: "Create token" }))
  expect(await screen.findByText("can't be empty")).toBeInTheDocument()
  expect(screen.getByLabelText("Name")).toBeInvalid()
})

it("scopes are described", async () => {
  mockFetch({ ...signedIn, "GET /api/tokens": { data: [] } })
  await open("/admin/settings/tokens")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: "New token" }))
  const group = screen.getByRole("group", { name: "Scope" })
  const lines = within(group).getAllByRole("radio").map((radio) => (radio.closest("label") as HTMLElement).textContent)
  expect(lines).toEqual([
    "Read: published content, for a website.",
    "Drafts: also unpublished drafts, for previews and powcket pull.",
    "Write: also create, change and delete content, for scripts and imports.",
  ])
  // The least a token can do is the default.
  expect(within(group).getByRole("radio", { name: /^Read/ })).toBeChecked()
})

it("never-used tokens say Never", async () => {
  mockFetch({ ...signedIn, "GET /api/tokens": { data: [token, used] } })
  await open("/admin/settings/tokens")
  const table = await screen.findByRole("table")
  expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Name", "Scope", "Ending", "Created", "Last used", "Actions"])
  const rows = within(table).getAllByRole("row").slice(1)
  const text = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent)
  expect(text(rows[0]!)).toEqual(["Website", "Read", "…ab12", formatDay(token.createdAt), "Never", "Remove"])
  expect(text(rows[1]!)).toEqual(["Previews", "Drafts", "…cd34", formatDay(used.createdAt), formatDay(used.lastUsedAt), "Remove"])
})

it("removing a token warns that it stops working", async () => {
  let all = [token, used]
  const mock = mockFetch({
    ...signedIn,
    "GET /api/tokens": () => ({ data: all }),
    "DELETE /api/tokens/t1": () => {
      all = [used]
      return { data: null }
    },
  })
  await open("/admin/settings/tokens")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: "Remove Website" }))
  const dialog = await screen.findByRole("dialog")
  expect(dialog).toHaveTextContent("Remove Website? Anything that uses it stops working.")
  expect(mock).not.toHaveBeenCalledWith("/api/tokens/t1", expect.anything())
  await user.click(within(dialog).getByRole("button", { name: "Remove" }))
  await waitFor(() => expect(screen.queryByText("Website")).toBeNull())
  expect(mock).toHaveBeenCalledWith("/api/tokens/t1", expect.objectContaining({ method: "DELETE" }))
  expect(screen.getByText("Previews")).toBeInTheDocument()
})

it("leaving without Done drops the invite link from the mutation cache", async () => {
  mockFetch({
    ...signedIn,
    "GET /api/invites": { data: [] },
    "GET /api/tokens": { data: [] },
    "POST /api/invites": { status: 201, data: { invite, code: "ABCDE-FGHIJ", link } },
  })
  const { router, queryClient } = await open("/admin/settings/invites")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: "Invite someone" }))
  await user.click(screen.getByRole("button", { name: "Create invite" }))
  expect(await screen.findByRole("textbox", { name: "Invite link" })).toHaveValue(link)
  expect(cacheHolds(queryClient, "ABCDE-FGHIJ")).toBe(true)
  await router.navigate({ to: "/settings/tokens" })
  expect(await screen.findByText("No tokens yet.")).toBeInTheDocument()
  await waitFor(() => expect(cacheHolds(queryClient, "ABCDE-FGHIJ")).toBe(false))
})

it("leaving without Done drops the token secret from the mutation cache", async () => {
  mockFetch({
    ...signedIn,
    "GET /api/invites": { data: [] },
    "GET /api/tokens": { data: [] },
    "POST /api/tokens": { status: 201, data: { token, secret: "pk_live_secret_ab12" } },
  })
  const { router, queryClient } = await open("/admin/settings/tokens")
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: "New token" }))
  await user.type(screen.getByLabelText("Name"), "Website")
  await user.click(screen.getByRole("button", { name: "Create token" }))
  expect(await screen.findByRole("textbox", { name: "Token" })).toHaveValue("pk_live_secret_ab12")
  expect(cacheHolds(queryClient, "pk_live_secret_ab12")).toBe(true)
  await router.navigate({ to: "/settings/invites" })
  expect(await screen.findByText("No open invites.")).toBeInTheDocument()
  await waitFor(() => expect(cacheHolds(queryClient, "pk_live_secret_ab12")).toBe(false))
})
