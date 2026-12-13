import { Outlet, createRoute } from "@tanstack/react-router"
import { schemaQuery } from "../api/queries.ts"
import { Shell } from "../components/Shell.tsx"
import { rootRoute } from "./root.tsx"

/** A layout with no path of its own. Login and join stay outside it, every other page sits inside. */
export const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "shell",
  // The sidebar is built from the schema, so it is read before any page renders.
  beforeLoad: async ({ context }) => {
    await context.queryClient.ensureQueryData(schemaQuery)
  },
  component: function ShellLayout() {
    const { auth } = shellRoute.useRouteContext()
    // The root route only lets a logged-in visitor through to here.
    return auth.user ? (
      <Shell user={auth.user}>
        <Outlet />
      </Shell>
    ) : null
  },
})
