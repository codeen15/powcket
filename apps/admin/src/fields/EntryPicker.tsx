import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query"
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"
import { findEntries, type Entry } from "../api/content.ts"
import { EntryTitle } from "../components/EntryTitle.tsx"
import { CommandEmpty, CommandInput, CommandItem, CommandList } from "../components/ui/command.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Key } from "../components/Key.tsx"
import { SEARCH_DELAY } from "../list/controls.tsx"
import { labelInSentence, labelOf } from "../schema/label.ts"
import { titleField } from "../schema/title.ts"
import { useSchema } from "../schema/useSchema.ts"

/** How many entries the picker shows, and how many more each "Load more" adds. */
export const PICKER_PAGE = 20

export type EntryPickerProps = {
  /** The collection to choose from. */
  collection: string
  /** Choosing one entry closes the picker. Choosing many keeps it open until Done, and choosing a chosen entry again undoes it. */
  multiple: boolean
  /** The ids already chosen. They are marked, so they cannot be added twice. */
  selected?: readonly string[]
  onPick(entry: Entry): void
  onClose(): void
}

/** A dialog that finds draft entries of one collection by title, newest first, a page at a time. Render it to open it. */
export function EntryPicker({ collection, multiple, selected = [], onPick, onClose }: EntryPickerProps) {
  const entity = useSchema().collections[collection]
  const title = entity ? titleField(entity) : null
  const uid = useId()
  const headingId = `${uid}-heading`
  const listId = `${uid}-list`
  const [text, setText] = useState("")
  const [search, setSearch] = useState("")
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), SEARCH_DELAY)
    return () => clearTimeout(timer)
  }, [text])

  const query = useInfiniteQuery({
    queryKey: ["entry-picker", collection, search],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      findEntries(collection, {
        where: search !== "" && title !== null ? { [title]: { contains: search } } : {},
        orderBy: { createdAt: "desc" },
        limit: PICKER_PAGE,
        offset: pageParam,
      }),
    // The old results stay up while a new search loads, so the list does not flash empty after each pause in typing.
    placeholderData: keepPreviousData,
    getNextPageParam: (last, pages) => (last.length === PICKER_PAGE ? pages.length * PICKER_PAGE : undefined),
  })
  const entries = query.data?.pages.flat() ?? []
  // Until the answer to the current search arrives, the list on screen belongs to an older one. It is shown so it does not flash
  // empty, but nothing in it can be chosen, and nothing said about it (no results, more to load) is true of the new search.
  const stale = text.trim() !== search || query.isPlaceholderData
  const current = Math.min(active, Math.max(entries.length - 1, 0))
  const optionId = (n: number) => `${uid}-option-${n}`

  useEffect(() => {
    document.getElementById(optionId(current))?.scrollIntoView?.({ block: "nearest" })
  })

  if (!entity) return null

  function pick(entry: Entry | undefined) {
    if (!entry || stale) return
    onPick(entry)
    if (!multiple) onClose()
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActive(Math.min(current + 1, entries.length - 1))
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActive(Math.max(current - 1, 0))
    } else if (event.key === "Enter") {
      event.preventDefault()
      pick(entries[current])
    }
  }

  const keyboard = {
    "aria-activedescendant": entries.length > 0 ? optionId(current) : undefined,
    onKeyDown,
  }

  return (
    <Dialog labelledBy={headingId} onClose={onClose}>
      <h2 id={headingId} className="text-lg font-semibold">
        Choose from {labelOf(collection, entity)}
      </h2>
      {title !== null ? (
        <CommandInput
          data-autofocus
          aria-label={`Search by ${labelInSentence(title, entity.fields[title])}`}
          placeholder={`Search by ${labelInSentence(title, entity.fields[title])}`}
          aria-controls={listId}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setActive(0)
          }}
          {...keyboard}
        />
      ) : null}
      <CommandList
        id={listId}
        ref={list}
        aria-label="Entries"
        aria-multiselectable={multiple || undefined}
        aria-busy={stale || undefined}
        // With no search box, the list takes the keys itself.
        {...(title === null ? { tabIndex: 0, "data-autofocus": true, ...keyboard } : {})}
        className={stale ? "max-h-80 opacity-60" : "max-h-80"}
      >
        {entries.map((entry, n) => (
          <CommandItem
            key={entry.id}
            id={optionId(n)}
            active={n === current}
            aria-selected={selected.includes(entry.id)}
            // Keep focus where the keys are.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => pick(entry)}
          >
            <EntryTitle entity={entity} entry={entry} />
          </CommandItem>
        ))}
      </CommandList>
      {query.isPending ? <p role="status" className="text-base text-muted">Loading…</p> : null}
      {query.isError ? <p role="alert" className="text-base text-danger">Could not load entries.</p> : null}
      {query.isSuccess && !stale && entries.length === 0 ? <CommandEmpty>No entries found.</CommandEmpty> : null}
      <div className="flex items-center justify-between gap-2">
        {query.hasNextPage && !stale ? (
          <Key size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? "Loading…" : "Load more"}
          </Key>
        ) : (
          <span />
        )}
        <Key variant={multiple ? "primary" : "default"} onClick={onClose}>
          {multiple ? "Done" : "Cancel"}
        </Key>
      </div>
    </Dialog>
  )
}
