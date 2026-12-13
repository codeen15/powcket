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
    if (collection) throw redirect({ to: "/c/$name", params: { name: collection }, replace: true })
    const singleton = Object.keys(schema.singletons ?? {})[0]
    if (singleton) throw redirect({ to: "/s/$name", params: { name: singleton }, replace: true })
  },
  component: () => (
    <p className="p-pad">This schema has no collections or singletons yet. Add one to the schema file, then reload.</p>
  ),
})

// The list and the editor arrive with the next tasks. These routes give the redirects above somewhere to land.
export const collectionRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/c/$name",
  component: () => <Placeholder name={collectionRoute.useParams().name} />,
})

export const singletonRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/s/$name",
  component: () => <Placeholder name={singletonRoute.useParams().name} />,
})

function Placeholder({ name }: { name: string }) {
  return (
    <h1 className="p-pad text-xl font-bold">{name}</h1>
  )
}
