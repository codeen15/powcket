import { queryOptions } from "@tanstack/react-query"
import { api } from "./client.ts"
import type { Role, User } from "./content.ts"

// These mirror what the server's account routes send and take (packages/server/src/auth/auth.ts and
// auth/permissions.ts). The admin never imports the server, so a change there needs the same change here.

/** What an API token may do: read published content, also read drafts, or also write. */
export type Scope = "read" | "drafts" | "write"

export type Invite = { id: string; role: Role; createdAt: string; expiresAt: string }

export type Token = {
  id: string
  name: string
  scope: Scope
  /** The last characters, to recognise it by. */
  ending: string
  createdAt: string
  /** Correct to the hour. */
  lastUsedAt: string | null
}

/** Only what changes is sent. A new password needs the current one with it. */
export type AccountChange = { name?: string; password?: string; currentPassword?: string }

/** Changes the logged-in person's own name or password, and answers with them as they are now. */
export const updateAccount = (change: AccountChange) => api<User>("PATCH", "/api/auth/me", change)

export const listUsers = () => api<User[]>("GET", "/api/users")
export const setRole = (id: string, role: Role) => api<User>("PATCH", `/api/users/${encodeURIComponent(id)}`, { role })
export const removeUser = (id: string) => api<null>("DELETE", `/api/users/${encodeURIComponent(id)}`)

export const listInvites = () => api<Invite[]>("GET", "/api/invites")
/** The code is shown once: the server keeps only a hash of it. The link is the join page's address with the code in it. */
export const createInvite = (role: Role) => api<{ invite: Invite; code: string; link: string }>("POST", "/api/invites", { role })
export const removeInvite = (id: string) => api<null>("DELETE", `/api/invites/${encodeURIComponent(id)}`)

export const listTokens = () => api<Token[]>("GET", "/api/tokens")
/** The secret is shown once: the server keeps only a hash of it. */
export const createToken = (input: { name: string; scope: Scope }) => api<{ token: Token; secret: string }>("POST", "/api/tokens", input)
export const removeToken = (id: string) => api<null>("DELETE", `/api/tokens/${encodeURIComponent(id)}`)

/** The lists are always asked again when a screen opens, because another owner may have changed them. */
export const usersQuery = queryOptions({ queryKey: ["users"], queryFn: listUsers, staleTime: 0 })
export const invitesQuery = queryOptions({ queryKey: ["invites"], queryFn: listInvites, staleTime: 0 })
export const tokensQuery = queryOptions({ queryKey: ["tokens"], queryFn: listTokens, staleTime: 0 })

export type FilesSettings = {
  /** The domain files are served from, or null for `defaultUrl`. */
  url: string | null
  defaultUrl: string
  /** Where files are kept, and why that doesn't work if it doesn't. */
  storage: { label: string; problem: string | null }
}

/** The server checks that the domain leads to it, unless forced. */
export const saveFilesUrl = (input: { url: string | null; force?: boolean }) => api<FilesSettings>("PUT", "/api/settings/files", input)
export const filesSettingsQuery = queryOptions({ queryKey: ["files-settings"], queryFn: () => api<FilesSettings>("GET", "/api/settings/files"), staleTime: 0 })

/** An address that hears about changes on the live site. */
export type Webhook = {
  id: string
  name: string
  url: string
  enabled: boolean
  createdAt: string
  lastSentAt: string | null
  failingSince: string | null
  /** Why the last try failed, such as "it answered 500". */
  problem: string | null
  nextAttemptAt: string | null
  /** When events were last given up on. */
  droppedAt: string | null
  /** How many events still have to be sent. */
  waiting: number
  /** Not called, because this is `powcket dev` and the address is on another computer. */
  skipped: boolean
}
/** The secret is shown once: the server never gives it again. */
export type MadeWebhook = { webhook: Webhook; secret: string }

const webhookPath = (id: string) => `/api/webhooks/${encodeURIComponent(id)}`
export const createWebhook = (input: { name: string; url: string }) => api<MadeWebhook>("POST", "/api/webhooks", input)
export const changeWebhook = ({ id, ...change }: { id: string; name?: string; url?: string; enabled?: boolean }) => api<Webhook>("PATCH", webhookPath(id), change)
export const renewWebhookSecret = (id: string) => api<MadeWebhook>("POST", `${webhookPath(id)}/secret`)
/** `problem` is null when the test arrived. */
export const testWebhook = (id: string) => api<{ problem: string | null }>("POST", `${webhookPath(id)}/test`)
export const retryWebhook = (id: string) => api<Webhook>("POST", `${webhookPath(id)}/retry`)
export const removeWebhook = (id: string) => api<null>("DELETE", webhookPath(id))
/** Asked again while the screen is open, because sending goes on by itself. */
export const webhooksQuery = queryOptions({
  queryKey: ["webhooks"],
  queryFn: () => api<Webhook[]>("GET", "/api/webhooks"),
  staleTime: 0,
  refetchInterval: 10_000,
})
