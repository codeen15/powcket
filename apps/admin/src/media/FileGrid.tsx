import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query"
import { useRef, useState, type KeyboardEvent } from "react"
import { findFiles, KINDS, type Kind, type MediaItem } from "../api/files.ts"
import { Key } from "../components/Key.tsx"
import { Choice, SearchBox } from "../list/controls.tsx"
import { FilePreview } from "./FilePreview.tsx"

const PAGE = 40
const kindLabels: Record<Kind, string> = { image: "Images", video: "Videos", document: "Documents", other: "Other" }

export type FileFilter = { search?: string | undefined; kind?: Kind | undefined }

/** The files that match, newest first, a page at a time. Everything that asks for the same files shares one answer. */
export function useFiles({ search, kind }: FileFilter) {
  const query = useInfiniteQuery({
    queryKey: ["files", { search, kind }],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => findFiles({ ...(search && { search }), ...(kind && { kind }), limit: PAGE, offset: pageParam }),
    getNextPageParam: (last, pages) => (pages.length * PAGE < last.total ? pages.length * PAGE : undefined),
    placeholderData: keepPreviousData,
    staleTime: 0,
  })
  // A file uploaded between two pages moves the rest along, so one can come twice.
  const files = [...new Map(query.data?.pages.flatMap((page) => page.files).map((file) => [file.id, file])).values()]
  return { query, files, total: query.data?.pages.at(-1)?.total }
}

/** The files as a grid to choose from, with a search, a filter and Load more. */
export function FileGrid({
  search,
  kind,
  onSearch,
  onKind,
  selectedId,
  onSelect,
}: FileFilter & {
  onSearch(search: string | undefined): void
  onKind(kind: Kind | undefined): void
  selectedId: string | null
  onSelect(file: MediaItem): void
}) {
  const { query, files } = useFiles({ search, kind })
  const list = useRef<HTMLDivElement>(null)
  const [activeId, setActiveId] = useState(selectedId)
  // Only one option can be reached with Tab. The arrow keys move between them.
  const active = [activeId, selectedId].find((id) => files.some((file) => file.id === id)) ?? files[0]?.id

  function onKeyDown(event: KeyboardEvent) {
    const options = [...(list.current?.children ?? [])] as HTMLElement[]
    const at = options.indexOf(event.target as HTMLElement)
    if (at < 0) return
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      onSelect(files[at]!)
      return
    }
    const to = moveTo(event.key, options, at)
    if (to === null) return
    event.preventDefault()
    setActiveId(files[to]!.id)
    options[to]!.focus()
  }

  const filtered = search !== undefined || kind !== undefined
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox label="Search names" value={search} onSearch={onSearch} />
        <Choice label="Kind" value={kind ?? ""} onChange={(value) => onKind(KINDS.find((kind) => kind === value))}>
          <option value="">All</option>
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kindLabels[kind]}
            </option>
          ))}
        </Choice>
      </div>
      {query.isError && files.length === 0 ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-danger">{query.error.message}</p>
          <Key onClick={() => void query.refetch()}>Try again</Key>
        </div>
      ) : query.isPending ? (
        <p role="status" className="text-muted">
          Loading files
        </p>
      ) : files.length === 0 ? (
        <div role="status" className="flex flex-col items-start gap-2">
          <p className="font-semibold">{filtered ? "No files match" : "No files yet"}</p>
          {filtered ? (
            <Key
              onClick={() => {
                onSearch(undefined)
                onKind(undefined)
              }}
            >
              Clear filters
            </Key>
          ) : (
            <p className="text-muted">Upload a file, or drop it here.</p>
          )}
        </div>
      ) : (
        <div
          ref={list}
          role="listbox"
          aria-label="Files"
          aria-busy={query.isPlaceholderData || undefined}
          onKeyDown={onKeyDown}
          className={`grid grid-cols-[repeat(auto-fill,minmax(calc(var(--space)*32),1fr))] gap-2 ${query.isPlaceholderData ? "opacity-60" : ""}`}
        >
          {files.map((file) => (
            <div
              key={file.id}
              role="option"
              aria-selected={file.id === selectedId}
              tabIndex={file.id === active ? 0 : -1}
              title={file.name}
              onFocus={() => setActiveId(file.id)}
              onClick={() => onSelect(file)}
              className={
                "relative flex min-w-0 cursor-pointer flex-col gap-1 rounded-md p-1.5 ring-1 ring-inset ring-line hover:bg-surface-2 " +
                "aria-selected:bg-surface-3 aria-selected:font-semibold aria-selected:ring-2 aria-selected:ring-focus " +
                "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus"
              }
            >
              <FilePreview file={file} size="grid" />
              <span className="truncate text-sm">{file.name}</span>
            </div>
          ))}
        </div>
      )}
      {query.hasNextPage && !query.isPlaceholderData ? (
        <Key className="self-center" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {query.isFetchingNextPage ? "Loading…" : "Load more"}
        </Key>
      ) : null}
    </div>
  )
}

/** Which option a key goes to, by where the options are on screen. Null if the key doesn't move. */
function moveTo(key: string, options: HTMLElement[], at: number): number | null {
  const last = options.length - 1
  if (key === "ArrowRight") return Math.min(at + 1, last)
  if (key === "ArrowLeft") return Math.max(at - 1, 0)
  if (key === "Home") return 0
  if (key === "End") return last
  if (key !== "ArrowDown" && key !== "ArrowUp") return null

  const { offsetTop: top, offsetLeft: left } = options[at]!
  const beyond = options.filter((option) => (key === "ArrowDown" ? option.offsetTop > top : option.offsetTop < top))
  const nextTop = key === "ArrowDown" ? beyond[0]?.offsetTop : beyond.at(-1)?.offsetTop
  const row = beyond.filter((option) => option.offsetTop === nextTop)
  // The last row can be shorter: then its last one.
  const target = row.find((option) => option.offsetLeft >= left) ?? row.at(-1)
  return target ? options.indexOf(target) : at
}
