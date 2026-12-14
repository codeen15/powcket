import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { Key } from "../components/Key.tsx"
import { shellRoute } from "./shell.tsx"

const failed = () => (
  <div role="alert" className="flex flex-col items-start gap-2 p-pad">
    <p>This page couldn't load. Reload the page to try again.</p>
    <Key onClick={() => window.location.reload()}>Reload</Key>
  </div>
)

export const releasesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/releases",
  component: lazyRouteComponent(() => import("../releases/ReleaseList.tsx"), "ReleaseList"),
  errorComponent: failed,
})

export const releaseRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/releases/$id",
  component: lazyRouteComponent(() => import("../releases/ReleasePage.tsx"), "ReleasePage"),
  errorComponent: failed,
})
