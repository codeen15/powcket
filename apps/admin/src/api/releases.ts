import { queryOptions } from "@tanstack/react-query"
import type { UpdatedBy } from "@powcket/schema"
import { api, type Issue } from "./client.ts"

// These mirror what the server's release routes send and take (packages/server/src/releases/releases.ts). The admin
// never imports the server, so a change there needs the same change here.

export type ReleaseStatus = "open" | "scheduled" | "publishing" | "published" | "failed"
export type ReleaseAction = "publish" | "unpublish"
export type ReleaseNote = "changed" | "needs_value" | "nothing_to_publish" | "gone"
/** Why a release couldn't go out. `type` is null when it isn't about one entry. */
export type ReleaseProblem = { type: string | null; entryId: string | null; title: string | null; message: string; path?: string }
export type ReleaseItem = {
  /** Null when the content type is gone. */
  type: string | null
  /** Null for a singleton. */
  entryId: string | null
  title: string | null
  action: ReleaseAction
  addedAt: string
  addedBy: UpdatedBy | null
  notes: ReleaseNote[]
  issues: Issue[]
  publishedVersion: number | null
}
export type ReleaseSummary = {
  id: string
  name: string
  status: ReleaseStatus
  items: number
  /** On a published release, only if it went out on schedule. */
  publishAt: string | null
  publishedAt: string | null
  late: boolean
  scheduledBy: UpdatedBy | null
  publishedBy: UpdatedBy | null
  createdAt: string
  problems: ReleaseProblem[]
}
export type Release = ReleaseSummary & { list: ReleaseItem[] }
export type ReleaseRef = {
  entryId: string | null
  action: ReleaseAction
  release: { id: string; name: string; status: ReleaseStatus; publishAt: string | null }
}

const path = (id: string) => `/api/releases/${encodeURIComponent(id)}`

export const createRelease = (name: string) => api<Release>("POST", "/api/releases", { name })
export const renameRelease = (id: string, name: string) => api<Release>("PATCH", path(id), { name })
export const deleteRelease = (id: string) => api<null>("DELETE", path(id))
/** Adds an entry, or moves it from the release it is in. A singleton has no `id`. */
export const addToRelease = (id: string, item: { type: string; id?: string; action: ReleaseAction }) => api<Release>("PUT", `${path(id)}/items`, item)
export const removeFromRelease = (id: string, type: string, entryId?: string) =>
  api<Release>("DELETE", `${path(id)}/items/${encodeURIComponent(type)}${entryId === undefined ? "" : `/${encodeURIComponent(entryId)}`}`)
/** The answer says whether it went out: its status is `published` or `failed`. */
export const publishRelease = (id: string) => api<Release>("POST", `${path(id)}/publish`)
/** `at` is an ISO time with its offset. */
export const scheduleRelease = (id: string, at: string) => api<Release>("POST", `${path(id)}/schedule`, { at })
export const unscheduleRelease = (id: string) => api<Release>("POST", `${path(id)}/unschedule`)

/** Everything about releases starts with this key, because most changes touch more than one of them. */
export const RELEASES_KEY = ["releases"] as const
/** Asked again now and then, because scheduled releases go out by themselves and the sidebar shows those that failed. */
export const releasesQuery = queryOptions({
  queryKey: [...RELEASES_KEY, "list"],
  queryFn: () => api<ReleaseSummary[]>("GET", "/api/releases"),
  staleTime: 0,
  refetchInterval: 60_000,
})
export const releaseQuery = (id: string) =>
  queryOptions({
    queryKey: [...RELEASES_KEY, "one", id],
    queryFn: () => api<Release>("GET", path(id)),
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.status === "scheduled" || query.state.data?.status === "publishing" ? 10_000 : false),
  })
/** The entries of a type that are in a release. */
export const releaseRefsQuery = (type: string) =>
  queryOptions({
    queryKey: [...RELEASES_KEY, "entries", type],
    queryFn: () => api<ReleaseRef[]>("GET", `/api/releases/entries/${encodeURIComponent(type)}`),
    staleTime: 0,
  })
