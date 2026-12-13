import type { QueryClient } from "@tanstack/react-query"
import { createRouter, type RouterHistory } from "@tanstack/react-router"
import { onUnauthorized } from "./api/client.ts"
import { authQuery } from "./api/queries.ts"
import { joinRoute } from "./routes/join.tsx"
import { loginRoute } from "./routes/login.tsx"
import { collectionRoute, homeRoute, singletonRoute } from "./routes/home.tsx"
import { rootRoute } from "./routes/root.tsx"

const routeTree = rootRoute.addChildren([homeRoute, loginRoute, joinRoute, collectionRoute, singletonRoute])

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({ routeTree, basepath: "/admin", context: { queryClient }, history })
}

export type AppRouter = ReturnType<typeof createAppRouter>

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter
  }
}

/** When the server says the session is gone, forget who was logged in and let the root route send the visitor to login. */
export function watchSession(router: AppRouter, queryClient: QueryClient): void {
  onUnauthorized(() => {
    queryClient.removeQueries({ queryKey: authQuery.queryKey })
    void router.invalidate()
  })
}
