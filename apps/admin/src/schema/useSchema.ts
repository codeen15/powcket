import type { SchemaDef } from "@powcket/schema"
import { useSuspenseQuery, type QueryClient } from "@tanstack/react-query"
import { schemaQuery } from "../api/queries.ts"
import { queryClient } from "../queryClient.ts"

/**
 * The schema, as the server has it now. The shell route loads it before any page renders, so this does not wait.
 * It is checked again when the window is focused (after 30 seconds), so a schema file edited while the admin
 * stays open reaches the forms.
 */
export function useSchema(): SchemaDef {
  return useSuspenseQuery({ ...schemaQuery, staleTime: 30_000, refetchOnWindowFocus: true }).data
}

/** Reads the schema again now. The editor calls this when the server says a field is unknown, because the schema moved on. */
export function refreshSchema(client: QueryClient = queryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: schemaQuery.queryKey })
}
