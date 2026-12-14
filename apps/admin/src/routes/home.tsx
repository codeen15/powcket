import { createRoute, redirect } from "@tanstack/react-router"
import { schemaQuery } from "../api/queries.ts"
import { menuSections } from "../schema/menu.ts"
import { shellRoute } from "./shell.tsx"

/** The admin's first page is the first thing to edit in the left menu. */
export const homeRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/",
  beforeLoad: async ({ context }) => {
    const schema = await context.queryClient.ensureQueryData(schemaQuery)
    const { groups, collections, singletons } = menuSections(schema)
    const first = [...groups.flatMap(({ types }) => types), ...collections, ...singletons][0]
    if (first?.kind === "collection") throw redirect({ to: "/c/$collection", params: { collection: first.name }, replace: true })
    if (first) throw redirect({ to: "/s/$singleton", params: { singleton: first.name }, replace: true })
  },
  component: () => (
    <p className="p-pad">This schema has no collections or singletons yet. Add one to the schema file, then reload.</p>
  ),
})
