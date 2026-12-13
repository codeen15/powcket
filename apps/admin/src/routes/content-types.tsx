import { createRoute, lazyRouteComponent, redirect } from "@tanstack/react-router"
import { Key } from "../components/Key.tsx"
import { shellRoute } from "./shell.tsx"

/** What the builder keeps in the address: the selected type as "collections.news", and the selected field's name. */
export type BuilderSearch = { type?: string; field?: string }

export const contentTypesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/content-types",
  validateSearch: (search: Record<string, unknown>): BuilderSearch => {
    const result: BuilderSearch = {}
    if (typeof search.type === "string" && search.type) result.type = search.type
    if (typeof search.field === "string" && search.field) result.field = search.field
    return result
  },
  // Only owners change the schema. The server decides again for every request.
  beforeLoad: ({ context }) => {
    if (context.auth.user?.role !== "owner") throw redirect({ to: "/", replace: true })
  },
  // The builder (and the schema checks it runs in the browser) is fetched only when an owner opens it.
  component: lazyRouteComponent(() => import("../builder/BuilderPage.tsx"), "BuilderPage"),
  // The router reloads the page once when the builder's code is gone after an update. This is for when that didn't help.
  errorComponent: () => (
    <div role="alert" className="flex flex-col items-start gap-2 p-pad">
      <p>The content type builder couldn't load. Reload the page to try again.</p>
      <Key onClick={() => window.location.reload()}>Reload</Key>
    </div>
  ),
})
