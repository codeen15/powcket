import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { KINDS, type Kind } from "../api/files.ts"
import { Key } from "../components/Key.tsx"
import { shellRoute } from "./shell.tsx"

/** What the library keeps in its address. `file` is the id of the one whose details are open. */
export type MediaSearch = { search?: string | undefined; kind?: Kind | undefined; file?: string | undefined }

export const mediaRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/media",
  // Anything that isn't a usable value becomes undefined, so a hand-edited address never breaks the page. It is named
  // as undefined, because the router keeps the raw value of what is left out.
  validateSearch: (search: Record<string, unknown>): MediaSearch => {
    // The router reads a search such as 2026 as a number.
    const text = ["string", "number", "boolean"].includes(typeof search.search) ? String(search.search) : ""
    return {
      search: text.trim() !== "" ? text : undefined,
      kind: KINDS.find((kind) => kind === search.kind),
      file: typeof search.file === "string" && search.file ? search.file : undefined,
    }
  },
  component: lazyRouteComponent(() => import("../media/MediaPage.tsx"), "MediaPage"),
  errorComponent: () => (
    <div role="alert" className="flex flex-col items-start gap-2 p-pad">
      <p>The media library couldn't load. Reload the page to try again.</p>
      <Key onClick={() => window.location.reload()}>Reload</Key>
    </div>
  ),
})
