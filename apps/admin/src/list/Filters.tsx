import type { EntityDef } from "@powcket/schema"
import { labelOf } from "../schema/label.ts"
import { titleField } from "../schema/title.ts"
import { Choice, SearchBox } from "./controls.tsx"
import { selectFields, type ListParams, type StatusFilter } from "./listQuery.ts"

/** How many select fields the list shows as columns. Every select field still gets a filter. */
export const SHOWN_SELECTS = 2

const statusOptions: [StatusFilter | "", string][] = [
  ["", "Any"],
  ["unpublished", "Draft"],
  ["published", "Published"],
  ["changed", "Changed"],
]

/**
 * Title search and the filters. `onChange` takes what to set in the address (undefined removes it), and whether it
 * replaces the current history entry.
 */
export function Filters({
  entity,
  params,
  onChange,
}: {
  entity: EntityDef
  params: ListParams
  onChange: (patch: Record<string, string | undefined>, options?: { replace?: boolean }) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-pad py-3">
      {titleField(entity) !== null ? (
        // A search replaces the address instead of adding to history, so Back doesn't step through each pause in typing.
        <SearchBox label="Search titles" value={params.q} onSearch={(q) => onChange({ q }, { replace: true })} />
      ) : null}
      {selectFields(entity).map(({ name, options }) => (
        <Choice key={name} label={labelOf(name, entity.fields[name])} value={params[`f.${name}`] ?? ""} onChange={(value) => onChange({ [`f.${name}`]: value || undefined })}>
          <option value="">All</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Choice>
      ))}
      <Choice label="Status" value={params.status ?? ""} onChange={(value) => onChange({ status: value || undefined })}>
        {statusOptions.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Choice>
    </div>
  )
}
