import { QueryClient } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import { api, onUnauthorized } from "../src/api/client.ts"
import { authQuery } from "../src/api/queries.ts"
import { watchSession, type AppRouter } from "../src/router.ts"
import { mockFetch, owner } from "./fetch.ts"

afterEach(() => {
  vi.unstubAllGlobals()
  onUnauthorized(null)
})

const ada = { ...owner, role: "owner" as const }
const editor = { ...owner, id: "u2", email: "ben@example.com", name: "Ben", role: "editor" as const }

/** A cache with what an owner saw, whose session then ended. */
async function endedSession() {
  const queryClient = new QueryClient()
  watchSession({ invalidate: async () => {} } as unknown as AppRouter, queryClient)
  queryClient.setQueryData(authQuery.queryKey, { needsSetup: false, user: ada })
  queryClient.setQueryData(["users"], [ada, editor])
  mockFetch({ "GET /api/users": { status: 401, error: { code: "unauthorized", message: "Log in first" } } })
  await expect(api("GET", "/api/users")).rejects.toMatchObject({ status: 401 })
  expect(queryClient.getQueryData(authQuery.queryKey)).toBeUndefined()
  return queryClient
}

it("forgets what the last person saw when someone else logs in on the same tab", async () => {
  const queryClient = await endedSession()
  queryClient.setQueryData(authQuery.queryKey, { needsSetup: false, user: editor })
  expect(queryClient.getQueryData(["users"])).toBeUndefined()
  expect(queryClient.getQueryData(authQuery.queryKey)).toEqual({ needsSetup: false, user: editor })
})

it("keeps what was loaded when the same person logs in again", async () => {
  const queryClient = await endedSession()
  queryClient.setQueryData(authQuery.queryKey, { needsSetup: false, user: ada })
  expect(queryClient.getQueryData(["users"])).toEqual([ada, editor])
})
