import type { Icon } from "@phosphor-icons/react"
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { EntityIcon, kindIcons, type EntityKind } from "../components/EntityIcon.tsx"
import { commonIcons, loadIcon, loadIconNames } from "../components/icons.ts"
import { Key } from "../components/Key.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Input } from "../components/ui/input.tsx"
import { Label } from "../components/ui/label.tsx"

/** Cells per row. The grid has this many columns, so Up and Down move by this much. */
const COLUMNS = 8
/** The most icons drawn at once. The set has about 1,500, and a search narrows it long before this matters. */
const MAX_SHOWN = 200

const words = (name: string) => name.replaceAll("-", " ")

/**
 * A key that shows a type's icon and opens a dialog to choose another. `value` is the icon's name, or undefined for
 * the kind's default, and choosing the default calls `onChange(undefined)`. The dialog is only rendered, and so the full
 * icon set only fetched, while it is open. With `of`, what the icon is for, the key shows only the icon and says the rest.
 */
export function IconPicker({
  kind,
  value,
  of,
  onChange,
}: {
  kind: EntityKind
  value: string | undefined
  of?: string
  onChange(icon: string | undefined): void
}) {
  const [open, setOpen] = useState(false)
  const labelId = useId()
  const keyId = useId()
  const chosen = value ? words(value) : "Default"
  const icon = <EntityIcon kind={kind} name={value} className="size-4" />
  return (
    <div className="flex flex-col gap-1">
      {of === undefined ? (
        <>
          <Label id={labelId} htmlFor={keyId}>
            Icon
          </Label>
          <Key id={keyId} aria-labelledby={`${labelId} ${keyId}`} icon={icon} onClick={() => setOpen(true)}>
            {chosen}
          </Key>
        </>
      ) : (
        <Key aria-label={`Icon of ${of}: ${chosen}`} title="Choose an icon" icon={icon} onClick={() => setOpen(true)} />
      )}
      {open ? (
        <IconDialog
          kind={kind}
          value={value}
          onClose={() => setOpen(false)}
          onChoose={(icon) => {
            setOpen(false)
            onChange(icon)
          }}
        />
      ) : null}
    </div>
  )
}

/** The default is the first cell, which `null` stands for. */
type Cell = string | null

function IconDialog({ kind, value, onChoose, onClose }: { kind: EntityKind; value: string | undefined; onChoose(icon: string | undefined): void; onClose(): void }) {
  const titleId = useId()
  const [names, setNames] = useState<string[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState("")
  /** The cell that has the tab stop, once an arrow key or a click has moved it. */
  const [moved, setMoved] = useState<number | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const cells = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    let current = true
    setFailed(false)
    loadIconNames().then(
      (loaded) => current && setNames(loaded),
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [attempt])

  const wanted = query.trim().toLowerCase().replace(/[-\s]+/g, " ")
  const matches = useMemo(() => (names ?? []).filter((name) => words(name).includes(wanted)), [names, wanted])
  const shown = matches.slice(0, MAX_SHOWN)
  // With nothing typed the default leads. While searching, the grid holds only what matches.
  const items: Cell[] = wanted === "" ? [null, ...shown] : shown
  const last = items.length - 1
  const chosen = items.indexOf(value ?? null)
  const tabStop = Math.min(moved ?? Math.max(chosen, 0), Math.max(last, 0))

  function focusCell(index: number) {
    setMoved(index)
    cells.current[index]?.focus()
  }

  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = Number((event.target as HTMLElement).dataset.index)
    if (Number.isNaN(index)) return
    const rowStart = index - (index % COLUMNS)
    let next: number
    switch (event.key) {
      case "ArrowRight":
        next = index + 1
        break
      case "ArrowLeft":
        next = index - 1
        break
      case "ArrowDown":
        // Below a short last row there is nothing in this column, so go to its end, unless this is already the last row
        next = index + COLUMNS <= last ? index + COLUMNS : rowStart + COLUMNS <= last ? last : index
        break
      case "ArrowUp":
        next = index - COLUMNS
        break
      case "Home":
        next = event.ctrlKey ? 0 : rowStart
        break
      case "End":
        next = event.ctrlKey ? last : Math.min(last, rowStart + COLUMNS - 1)
        break
      default:
        return
    }
    event.preventDefault()
    focusCell(Math.max(0, Math.min(next, last)))
  }

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="text-lg font-semibold">
        Choose an icon
      </h2>
      <Input
        ref={search}
        type="search"
        data-autofocus
        aria-label="Search icons"
        placeholder="Search icons"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setMoved(null)
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && last >= 0) {
            event.preventDefault()
            focusCell(tabStop)
          }
        }}
      />
      {names === null ? (
        failed ? (
          <div className="flex items-center gap-2">
            <p role="alert" className="text-sm text-danger">
              The icons couldn't be loaded.
            </p>
            <Key size="sm" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </Key>
          </div>
        ) : (
          <p role="status" className="text-sm text-muted">
            Loading icons…
          </p>
        )
      ) : (
        <>
          {items.length > 0 ? (
            <div role="group" aria-label="Icons" onKeyDown={onGridKeyDown} className="grid max-h-72 grid-cols-8 gap-1 overflow-y-auto p-1">
              {items.map((name, index) => {
                const label = name === null ? "Default" : words(name)
                return (
                  <button
                    key={name ?? "default"}
                    ref={(element) => {
                      cells.current[index] = element
                    }}
                    type="button"
                    data-index={index}
                    aria-label={label}
                    aria-pressed={name === (value ?? null)}
                    title={name === null ? `Default: ${words(kindIcons[kind])}` : label}
                    tabIndex={index === tabStop ? 0 : -1}
                    onClick={() => onChoose(name ?? undefined)}
                    onFocus={() => setMoved(index)}
                    className={
                      "flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-sm border border-solid border-transparent text-text select-none " +
                      "hover:bg-surface-2 aria-pressed:bg-surface-3 aria-pressed:ring-2 aria-pressed:ring-accent aria-pressed:ring-inset " +
                      "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus"
                    }
                  >
                    {name === null ? (
                      <>
                        <EntityIcon kind={kind} className="size-5" />
                        <span aria-hidden="true" className="text-xs text-muted">
                          Default
                        </span>
                      </>
                    ) : (
                      <Glyph name={name} />
                    )}
                  </button>
                )
              })}
            </div>
          ) : null}
          <p role="status" className="text-sm text-muted">
            {matches.length === 0
              ? `No icons match "${query.trim()}".`
              : matches.length > MAX_SHOWN
                ? `Showing the first ${MAX_SHOWN} of ${matches.length}. Refine your search to see more.`
                : `${matches.length} ${matches.length === 1 ? "icon" : "icons"}`}
          </p>
        </>
      )}
      <div className="flex justify-end">
        <Key onClick={onClose}>Cancel</Key>
      </div>
    </Dialog>
  )
}

/** One icon of the set. The common ones are there at once, the rest after the full set arrives. */
function Glyph({ name }: { name: string }) {
  const common = commonIcons[name]
  const [loaded, setLoaded] = useState<{ icon: Icon } | null>(null)
  useEffect(() => {
    if (common) return
    let current = true
    void loadIcon(name).then((icon) => current && icon && setLoaded({ icon }))
    return () => {
      current = false
    }
  }, [name, common])
  const Shown = common ?? loaded?.icon
  return Shown ? <Shown aria-hidden="true" className="size-5" /> : <span aria-hidden="true" className="size-5" />
}
