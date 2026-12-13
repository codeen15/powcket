import type { EntityDef } from "@powcket/schema"
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass"
import { useEffect, useRef, useState } from "react"
import { labelOf } from "../schema/label.ts"
import { titleField } from "../schema/title.ts"
import { selectFields, type ListParams, type StatusFilter } from "./listQuery.ts"

/** How long to wait after the last key before the list is asked again. */
export const SEARCH_DELAY = 250

/** How many select fields the list shows as columns. Every select field still gets a filter. */
export const SHOWN_SELECTS = 2

const controlBox =
  "flex h-ctl items-center gap-2 rounded-sm border border-solid border-line-strong bg-surface-2 px-2 text-muted " +
  "focus-within:outline-solid focus-within:outline-(length:--focus-w) focus-within:outline-offset-(length:--focus-w) focus-within:outline-focus"

function Choice({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <label className={controlBox}>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)} className="bg-transparent font-semibold text-text outline-none">
        {children}
      </select>
    </label>
  )
}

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
  const [text, setText] = useState(params.q ?? "")
  // The last search this component put in the address, so a change from elsewhere (Clear filters, Back) can be told apart from our own.
  const sent = useRef(params.q)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const searchable = titleField(entity) !== null

  useEffect(() => {
    if (params.q === sent.current) return
    sent.current = params.q
    clearTimeout(timer.current)
    setText(params.q ?? "")
  }, [params.q])
  useEffect(() => () => clearTimeout(timer.current), [])

  function type(value: string) {
    setText(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const q = value.trim() === "" ? undefined : value
      sent.current = q
      // A search replaces the address instead of adding to history, so Back doesn't step through each pause in typing.
      onChange({ q }, { replace: true })
    }, SEARCH_DELAY)
  }

  return (
    <div className="flex flex-wrap items-center gap-2 px-pad pb-3">
      {searchable ? (
        <label className={`${controlBox} max-w-75 flex-1`}>
          <MagnifyingGlassIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="sr-only">Search titles</span>
          <input
            type="search"
            value={text}
            onChange={(event) => type(event.target.value)}
            placeholder="Search titles"
            className="w-full min-w-0 bg-transparent text-text outline-none placeholder:text-muted"
          />
        </label>
      ) : null}
      {selectFields(entity).map(({ name, options }) => (
        <Choice key={name} label={labelOf(name)} value={params[`f.${name}`] ?? ""} onChange={(value) => onChange({ [`f.${name}`]: value || undefined })}>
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
