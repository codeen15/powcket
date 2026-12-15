import { hashKey, type QueryClient } from "@tanstack/react-query"
import { createRouter, type RouterHistory } from "@tanstack/react-router"
import { onUnauthorized } from "./api/client.ts"
import { authQuery } from "./api/queries.ts"
import { collectionApiRoute, singletonApiRoute } from "./routes/api.tsx"
import { joinRoute } from "./routes/join.tsx"
import { loginRoute } from "./routes/login.tsx"
import { editorRoute, entryRoute, newEntryRoute, singletonRoute } from "./routes/editor.tsx"
import { homeRoute } from "./routes/home.tsx"
import { listRoute } from "./routes/list.tsx"
import { mediaRoute } from "./routes/media.tsx"
import { releaseRoute, releasesRoute } from "./routes/releases.tsx"
import { rootRoute } from "./routes/root.tsx"
import { contentTypesRoute } from "./routes/content-types.tsx"
import { settingsRoutes } from "./routes/settings.tsx"
import { shellRoute } from "./routes/shell.tsx"

const routeTree = rootRoute.addChildren([
  loginRoute,
  joinRoute,
  shellRoute.addChildren([homeRoute, listRoute, collectionApiRoute, singletonApiRoute, editorRoute.addChildren([newEntryRoute, entryRoute, singletonRoute]), mediaRoute, contentTypesRoute, releasesRoute, releaseRoute, settingsRoutes]),
])

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({ routeTree, basepath: "/admin", context: { queryClient }, history })
}

export type AppRouter = ReturnType<typeof createAppRouter>

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter
  }
}

/**
 * When the server says the session is gone, forget who was logged in and let the root route send the visitor to login.
 * The rest of the cache is kept for the same person, as an editor's unsaved changes are, but it is theirs: when someone
 * else logs in on this tab, it is dropped.
 */
export function watchSession(router: AppRouter, queryClient: QueryClient): void {
  onUnauthorized(() => {
    queryClient.removeQueries({ queryKey: authQuery.queryKey })
    void router.invalidate()
  })
  const auth = hashKey(authQuery.queryKey)
  let last: string | undefined
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.query.queryHash !== auth) return
    const id = (event.query.state.data as { user?: { id: string } | null } | undefined)?.user?.id
    if (id === undefined) return
    if (last !== undefined && id !== last) queryClient.removeQueries({ predicate: (query) => query.queryHash !== auth })
    last = id
  })
}
