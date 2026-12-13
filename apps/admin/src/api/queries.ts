import { queryOptions } from "@tanstack/react-query"
import { getAuth, getSchema } from "./content.ts"

/** Who is logged in. Fresh for a short while, so moving between pages does not ask every time. */
export const authQuery = queryOptions({ queryKey: ["auth"], queryFn: getAuth, staleTime: 30_000 })

/** The schema only changes when the server restarts, so it is read once per visit. */
export const schemaQuery = queryOptions({ queryKey: ["schema"], queryFn: getSchema, staleTime: Infinity })
