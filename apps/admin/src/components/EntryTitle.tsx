import type { EntityDef } from "@powcket/schema"
import { titleOf } from "../schema/title.ts"

/**
 * An entry's name. Every place that shows one (the list, the breadcrumb, the relation picker) renders it through
 * this component, so an entry with an empty, blank or missing title reads "Untitled" everywhere.
 */
export function EntryTitle({ entity, entry }: { entity: EntityDef; entry: Record<string, unknown> }) {
  const title = titleOf(entity, entry)
  return title === null ? <span className="text-muted">Untitled</span> : <>{title}</>
}
