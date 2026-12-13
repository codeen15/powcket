import { createRoute, redirect } from "@tanstack/react-router"
import { shellRoute } from "./shell.tsx"

export const contentTypesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/content-types",
  // Only owners change the schema. The server decides again for every request.
  beforeLoad: ({ context }) => {
    if (context.auth.user?.role !== "owner") throw redirect({ to: "/", replace: true })
  },
  component: () => (
    <div className="flex flex-col gap-2 p-pad">
      <h1 className="text-xl font-bold">Content types</h1>
      <p>The content type builder arrives in a later update. Until then, edit powcket.schema.ts. powcket dev applies each change.</p>
    </div>
  ),
})
