import type { QueryClient } from "@tanstack/react-query"
import { Outlet, createRootRouteWithContext, redirect } from "@tanstack/react-router"
import { authQuery } from "../api/queries.ts"
import { ApiFailure } from "../api/client.ts"
import { Key } from "../components/Key.tsx"

export type RouterContext = { queryClient: QueryClient }

const PUBLIC = ["/login", "/join"]

export const rootRoute = createRootRouteWithContext<RouterContext>()({
  // Every page needs to know who is logged in. A visitor without a session only gets login and join.
  beforeLoad: async ({ context, location }) => {
    const auth = await context.queryClient.fetchQuery(authQuery)
    const isPublic = PUBLIC.includes(location.pathname)
    if (auth.user) {
      if (isPublic) throw redirect({ to: "/", replace: true })
    } else if (!isPublic) {
      const code = (location.search as { code?: unknown }).code
      if (auth.needsSetup && typeof code === "string" && code) throw redirect({ to: "/join", search: { code }, replace: true })
      // Where they were going, so login can take them back. The router's own paths do not include the base.
      const next = location.href === "/" ? undefined : `/admin${location.href}`
      throw redirect({ to: "/login", search: { next }, replace: true })
    }
    return { auth }
  },
  component: Outlet,
  errorComponent: ({ error, reset }) => (
    <main className="grid min-h-screen place-items-center bg-body p-pad text-text">
      <div className="flex flex-col items-start gap-2">
        <h1 className="text-xl font-bold">Something went wrong</h1>
        <p role="alert">{error instanceof ApiFailure ? error.message : "The admin could not load this page."}</p>
        <Key onClick={reset}>Try again</Key>
      </div>
    </main>
  ),
  notFoundComponent: () => (
    <main className="grid min-h-screen place-items-center bg-body p-pad text-text">
      <h1 className="text-xl font-bold">There is nothing at this address</h1>
    </main>
  ),
})
