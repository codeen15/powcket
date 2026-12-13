import { createRoute, redirect } from "@tanstack/react-router"
import { schemaQuery } from "../api/queries.ts"
import { shellRoute } from "./shell.tsx"

/** The admin's first page is the first thing there is to edit. */
export const homeRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/",
  beforeLoad: async ({ context }) => {
    const schema = await context.queryClient.ensureQueryData(schemaQuery)
    const collection = Object.keys(schema.collections ?? {})[0]
    if (collection) throw redirect({ to: "/c/$collection", params: { collection }, replace: true })
    const singleton = Object.keys(schema.singletons ?? {})[0]
    if (singleton) throw redirect({ to: "/s/$singleton", params: { singleton }, replace: true })
  },
  component: () => (
    <p className="p-pad">This schema has no collections or singletons yet. Add one to the schema file, then reload.</p>
  ),
})
