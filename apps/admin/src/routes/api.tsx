import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { Key } from "../components/Key.tsx"
import { shellRoute } from "./shell.tsx"

/** `entry` is the id of the only entry to show. */
export type ApiSearch = { entry?: string | undefined }

const errorComponent = () => (
  <div role="alert" className="flex flex-col items-start gap-2 p-pad">
    <p>The API page couldn't load. Reload the page to try again.</p>
    <Key onClick={() => window.location.reload()}>Reload</Key>
  </div>
)

// Entry ids are made by the server and never "api", so this address can't be an entry's.
export const collectionApiRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/c/$collection/api",
  validateSearch: (search: Record<string, unknown>): ApiSearch => ({
    entry: typeof search.entry === "string" && search.entry ? search.entry : undefined,
  }),
  component: lazyRouteComponent(() => import("../apiPage/ApiPage.tsx"), "CollectionApi"),
  errorComponent,
})

export const singletonApiRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/s/$singleton/api",
  component: lazyRouteComponent(() => import("../apiPage/ApiPage.tsx"), "SingletonApi"),
  errorComponent,
})
