import type { EntityDef } from "@powcket/schema"
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown"
import { CaretUpIcon } from "@phosphor-icons/react/dist/csr/CaretUp"
import { Link } from "@tanstack/react-router"
import { useEffect, useRef } from "react"
import type { Entry } from "../api/content.ts"
import { EntryTitle } from "../components/EntryTitle.tsx"
import { StatusLabel } from "../components/StatusLabel.tsx"
import { formatUpdated } from "../format/updated.ts"
import { labelOf } from "../schema/label.ts"
import { statusOf } from "../schema/status.ts"
import { titleField, titleOf } from "../schema/title.ts"
import { SHOWN_SELECTS } from "./Filters.tsx"
import { selectFields, sortOf, type ListParams } from "./listQuery.ts"

const checkbox =
  "size-4 accent-accent focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus"
const headCell = "border-b border-solid border-line px-cell pb-1.5 text-left text-sm font-medium text-muted first:pl-pad"
const cell = "h-row border-b border-solid border-line-soft px-cell whitespace-nowrap first:pl-pad"

function SortHeader({ label, field, params, entity, onSort }: { label: string; field: string; params: ListParams; entity: EntityDef; onSort: (field: string) => void }) {
  const current = sortOf(entity, params.sort)
  const active = current.field === field
  const Caret = current.dir === "asc" ? CaretUpIcon : CaretDownIcon
  return (
    <th scope="col" className={headCell} aria-sort={active ? (current.dir === "asc" ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        onClick={() => onSort(field)}
        className="inline-flex items-center gap-1 rounded-sm font-medium hover:text-text focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
      >
        {label}
        {active ? <Caret aria-hidden="true" className="size-3" /> : null}
      </button>
    </th>
  )
}

/** One page of entries. A row opens the editor, and its checkbox selects it for the bulk actions. */
export function EntryTable({
  collection,
  entity,
  entries,
  params,
  selected,
  onSelect,
  onSelectAll,
  onSort,
  onOpen,
}: {
  collection: string
  entity: EntityDef
  entries: Entry[]
  params: ListParams
  selected: ReadonlySet<string>
  onSelect: (id: string, on: boolean) => void
  onSelectAll: (on: boolean) => void
  onSort: (field: string) => void
  onOpen: (id: string) => void
}) {
  const columns = selectFields(entity).slice(0, SHOWN_SELECTS)
  const title = titleField(entity)
  const all = useRef<HTMLInputElement>(null)
  const count = entries.filter((entry) => selected.has(entry.id)).length
  useEffect(() => {
    if (all.current) all.current.indeterminate = count > 0 && count < entries.length
  }, [count, entries.length])

  return (
    <table className="w-full border-collapse">
      <thead>
        <tr>
          <th scope="col" className={headCell}>
            <input
              ref={all}
              type="checkbox"
              aria-label="Select all on this page"
              checked={entries.length > 0 && count === entries.length}
              onChange={(event) => onSelectAll(event.target.checked)}
              className={checkbox}
            />
          </th>
          {title !== null ? (
            <SortHeader label="Title" field={title} params={params} entity={entity} onSort={onSort} />
          ) : (
            <th scope="col" className={headCell}>
              Title
            </th>
          )}
          {columns.map(({ name }) => (
            <th key={name} scope="col" className={headCell}>
              {labelOf(name)}
            </th>
          ))}
          <th scope="col" className={headCell}>
            Status
          </th>
          <SortHeader label="Updated" field="updatedAt" params={params} entity={entity} onSort={onSort} />
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => {
          const name = titleOf(entity, entry) ?? "Untitled"
          return (
            <tr
              key={entry.id}
              data-collection={collection}
              onClick={(event) => {
                // The checkbox and the title link do their own thing.
                if (!(event.target as Element).closest("a, button, input, label")) onOpen(entry.id)
              }}
              className="cursor-pointer hover:bg-surface-2"
            >
              <td className={cell}>
                <input
                  type="checkbox"
                  aria-label={`Select ${name}`}
                  checked={selected.has(entry.id)}
                  onChange={(event) => onSelect(entry.id, event.target.checked)}
                  className={checkbox}
                />
              </td>
              <td className={`${cell} w-full max-w-0 overflow-hidden font-semibold text-ellipsis`}>
                <Link
                  // The editor's route arrives with the next task, so its path is not in the route tree's types yet.
                  to={"/c/$collection/$id" as string}
                  params={{ collection, id: entry.id } as never}
                  className="rounded-sm focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
                >
                  <EntryTitle entity={entity} entry={entry} />
                </Link>
              </td>
              {columns.map(({ name: field }) => (
                <td key={field} className={cell}>
                  {typeof entry[field] === "string" && entry[field] !== "" ? (
                    <span className="inline-block rounded-sm bg-surface-2 px-1.5 text-sm ring-1 ring-inset ring-line">{entry[field] as string}</span>
                  ) : null}
                </td>
              ))}
              <td className={cell}>
                <StatusLabel status={statusOf(entry)} />
              </td>
              <td className={`${cell} text-muted`}>
                <time dateTime={entry.updatedAt} title={new Date(entry.updatedAt).toLocaleString()} className="block leading-tight">
                  {formatUpdated(entry.updatedAt)}
                </time>
                {entry.updatedBy ? <span className="block text-xs leading-tight">{entry.updatedBy.name}</span> : null}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
