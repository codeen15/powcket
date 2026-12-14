import { ArrowDownIcon } from "@phosphor-icons/react/dist/csr/ArrowDown"
import { ArrowUpIcon } from "@phosphor-icons/react/dist/csr/ArrowUp"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useEffect, useRef, useState, type ReactNode } from "react"
import type { EntityDef } from "@powcket/schema"
import { findEntries, type Entry } from "../api/content.ts"
import { EntryTitle } from "../components/EntryTitle.tsx"
import { Key } from "../components/Key.tsx"
import { labelOf } from "../schema/label.ts"
import { titleOf } from "../schema/title.ts"
import { useSchema } from "../schema/useSchema.ts"
import { EntryPicker } from "./EntryPicker.tsx"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

type Ref = { id: string }
type Value = Ref | Ref[] | null | undefined

/** The most ids one title query asks for. The server answers at most this many entries. */
const MAX_LINKED = 500

/** What to focus once the next render is on the page. */
type Restore = { kind: "opener" } | { kind: "move"; id: string; dir: "up" | "down" }

/** One relation field. The value is `{ id }`, or `null` for nothing, and a list of `{ id }` when the field takes many. */
export function RelationInput({ name, field, value, onChange, issues }: FieldProps<Value>) {
  const many = field.type === "relation" && field.many === true
  const to = field.type === "relation" ? field.to : ""
  const entity = useSchema().collections[to]
  const refs: Ref[] = many ? (Array.isArray(value) ? value : []) : value && !Array.isArray(value) ? [value] : []
  const ids = refs.map((ref) => ref.id)

  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const moves = useRef(new Map<string, HTMLButtonElement | null>())
  const restore = useRef<Restore | null>(null)

  // One request for every linked title, kept apart from the picker's so a long list is still one round trip.
  const sorted = [...new Set(ids)].sort()
  const titles = useQuery({
    queryKey: ["relation-titles", to, sorted],
    queryFn: () => findEntries(to, { where: { id: { in: sorted } }, limit: Math.min(sorted.length, MAX_LINKED) }),
    enabled: sorted.length > 0 && entity !== undefined,
    placeholderData: keepPreviousData,
  })
  const found = new Map((titles.data ?? []).map((entry) => [entry.id, entry]))
  const settled = !titles.isFetching && !titles.isPlaceholderData

  // A button that was pressed may be gone or moved by the time the new value is drawn, so focus is put back by hand.
  useEffect(() => {
    const target = restore.current
    restore.current = null
    if (!target) return
    if (target.kind === "opener") {
      opener.current?.focus()
      return
    }
    const wanted = moves.current.get(`${target.id}:${target.dir}`)
    // At the end of the list that direction is no longer possible, so the other one is the nearest thing.
    const fallback = moves.current.get(`${target.id}:${target.dir === "up" ? "down" : "up"}`)
    ;(wanted && !wanted.disabled ? wanted : fallback)?.focus()
  })

  function setRefs(next: Ref[], focus: Restore | null) {
    restore.current = focus
    onChange(many ? next : (next[0] ?? null))
  }

  function move(index: number, dir: "up" | "down") {
    const to = dir === "up" ? index - 1 : index + 1
    const next = [...refs]
    ;[next[index], next[to]] = [next[to]!, next[index]!]
    setRefs(next, { kind: "move", id: refs[index]!.id, dir })
  }

  function toggle(entry: Entry) {
    // The picker is still open and has the focus, so nothing is moved.
    setRefs(ids.includes(entry.id) ? refs.filter((ref) => ref.id !== entry.id) : [...refs, { id: entry.id }], null)
  }

  if (!entity) {
    return (
      <FieldShell label={labelOf(name, field)} required={field.required} issues={issues}>
        {({ id, "aria-describedby": describedBy }) => (
          <output id={id} aria-describedby={describedBy} className="text-base text-muted">
            This field points at a collection that is not in the schema.
          </output>
        )}
      </FieldShell>
    )
  }

  /** The words for a linked entry in a button's name: its title, or why there is none. */
  function nameOf(ref: Ref): string {
    const entry = found.get(ref.id)
    if (entry) return titleOf(entity!, entry) ?? "Untitled"
    return titles.isError ? ref.id : settled ? "Missing entry" : "Loading"
  }

  function shown(ref: Ref): ReactNode {
    const entry = found.get(ref.id)
    if (entry) return <EntryTitle entity={entity as EntityDef} entry={entry} />
    if (titles.isError) return <span className="font-mono text-muted">{ref.id}</span>
    return settled ? <span className="text-danger">Missing entry</span> : <span className="text-muted">Loading…</span>
  }

  const row = "flex min-h-ctl items-center gap-2 rounded-sm border border-solid border-line bg-surface px-2 text-base text-text"

  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={issues}>
      {({ id, "aria-describedby": describedBy, "aria-invalid": invalid }, labelId) => (
        // The label's `for` cannot reach a button that has its own name, so the group takes the label instead.
        <div id={id} role="group" aria-labelledby={labelId} aria-describedby={describedBy} aria-invalid={invalid} className="flex flex-col gap-2">
          {many && refs.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {refs.map((ref, index) => {
                const label = nameOf(ref)
                const keyFor = (dir: "up" | "down") => (button: HTMLButtonElement | null) => {
                  moves.current.set(`${ref.id}:${dir}`, button)
                }
                return (
                  <li key={ref.id} className={row}>
                    <span className="min-w-0 flex-1 truncate">{shown(ref)}</span>
                    <Key ref={keyFor("up")} variant="ghost" size="sm" icon={<ArrowUpIcon />} aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => move(index, "up")} />
                    <Key ref={keyFor("down")} variant="ghost" size="sm" icon={<ArrowDownIcon />} aria-label={`Move ${label} down`} disabled={index === refs.length - 1} onClick={() => move(index, "down")} />
                    <Key variant="ghost" size="sm" icon={<XIcon />} aria-label={`Remove ${label}`} onClick={() => setRefs(refs.filter((_, n) => n !== index), { kind: "opener" })} />
                  </li>
                )
              })}
            </ul>
          ) : null}
          {!many && refs[0] ? (
            <div className="flex items-center gap-2">
              <Key
                ref={opener}
                size="sm"
                className="min-w-0 flex-1 justify-start truncate"
                aria-label={`${labelOf(name, field)}: ${nameOf(refs[0])}, change`}
                onClick={() => setOpen(true)}
              >
                {shown(refs[0])}
              </Key>
              <Key variant="ghost" size="sm" icon={<XIcon />} aria-label={`Remove ${nameOf(refs[0])}`} onClick={() => setRefs([], { kind: "opener" })} />
            </div>
          ) : null}
          {many || !refs[0] ? (
            <div>
              <Key ref={opener} size="sm" onClick={() => setOpen(true)}>
                {many ? "Add entries" : "Choose entry"}
              </Key>
            </div>
          ) : null}
          {open ? (
            <EntryPicker
              collection={to}
              multiple={many}
              selected={ids}
              onPick={many ? toggle : (entry) => setRefs([{ id: entry.id }], { kind: "opener" })}
              onClose={() => {
                restore.current = { kind: "opener" }
                setOpen(false)
              }}
            />
          ) : null}
        </div>
      )}
    </FieldShell>
  )
}
