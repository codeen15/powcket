import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { createRoute, useNavigate } from "@tanstack/react-router"
import type { EntityDef } from "@powcket/schema"
import { CaretLeftIcon } from "@phosphor-icons/react/dist/csr/CaretLeft"
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight"
import { CodeIcon } from "@phosphor-icons/react/dist/csr/Code"
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import { useEffect, useState } from "react"
import { countEntries, findEntries } from "../api/content.ts"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { Key } from "../components/Key.tsx"
import { PageBar } from "../components/PageBar.tsx"
import { BulkBar } from "../list/BulkBar.tsx"
import { EntryTable } from "../list/EntryTable.tsx"
import { Filters } from "../list/Filters.tsx"
import { PAGE_SIZE, countQuery, listQuery, parseListSearch, sortOf, type ListParams } from "../list/listQuery.ts"
import { labelOf } from "../schema/label.ts"
import { useSchema } from "../schema/useSchema.ts"
import { shellRoute } from "./shell.tsx"

export const listRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/c/$collection",
  validateSearch: parseListSearch,
  component: function ListRoute() {
    const { collection } = listRoute.useParams()
    const entity = useSchema().collections[collection]
    if (!entity) return <p className="p-pad">{`There is no collection called ${collection}.`}</p>
    // Keyed, so moving between collections starts with no selection and an empty search box.
    return <EntryList key={collection} collection={collection} entity={entity} />
  },
})

type Patch = Record<string, string | number | undefined>

function EntryList({ collection, entity }: { collection: string; entity: EntityDef }) {
  const params = listRoute.useSearch() as ListParams
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())

  const query = listQuery(entity, params)
  const counted = countQuery(query)
  const rows = useQuery({ queryKey: ["list", collection, "rows", query], queryFn: () => findEntries(collection, query), placeholderData: keepPreviousData })
  const total = useQuery({ queryKey: ["list", collection, "count", counted], queryFn: () => countEntries(collection, counted), placeholderData: keepPreviousData })

  /** Sets (or with undefined, removes) values in the address. Any change but a page change goes back to the first page. */
  function update(patch: Patch, options: { replace?: boolean } = {}) {
    void navigate({
      to: ".",
      replace: options.replace,
      search: ((prev: ListParams) => {
        const next: Record<string, unknown> = { ...prev, ...("page" in patch ? {} : { page: undefined }), ...patch }
        for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
        return next
      }) as never,
    })
  }

  function sortBy(field: string) {
    const current = sortOf(entity, params.sort)
    const dir = current.field === field && current.dir === "asc" ? "desc" : "asc"
    // Newest first is the default, so it is not kept in the address.
    update({ sort: dir === "desc" ? (field === "updatedAt" ? undefined : `-${field}`) : field })
  }

  function clearFilters() {
    void navigate({ to: ".", search: (params.sort ? { sort: params.sort } : {}) as never })
  }

  const entries = rows.data ?? []
  const loaded = rows.isSuccess && !rows.isPlaceholderData
  const page = params.page ?? 1
  const filtered = Object.keys(params).some((key) => key === "q" || key === "status" || key.startsWith("f."))

  // A page that no longer exists (the last entry on it was deleted) goes back to the first.
  useEffect(() => {
    if (loaded && entries.length === 0 && page > 1) update({ page: undefined }, { replace: true })
  })
  // What was selected belongs to the page it was selected on.
  const key = JSON.stringify(query)
  useEffect(() => setSelected(new Set()), [key])

  const empty = loaded && entries.length === 0 && page === 1
  const chosen = entries.filter((entry) => selected.has(entry.id))
  const count = total.data
  const first = (page - 1) * PAGE_SIZE + 1
  const openEditor = (id: string) => void navigate({ to: "/c/$collection/$id", params: { collection, id } })

  const newEntry = (
    <Key variant="primary" icon={<PlusIcon className="size-4" />} onClick={() => void navigate({ to: "/c/$collection/new", params: { collection } })}>
      New entry
    </Key>
  )

  return (
    <div className="flex flex-1 flex-col">
      <PageBar>
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <EntityIcon kind="collection" name={entity.icon} filled className="size-5 shrink-0 text-accent-text" />
          {labelOf(collection, entity)}
          {count !== undefined ? (
            <span className="text-sm font-normal text-muted">{filtered ? `${count} matching` : count === 1 ? "1 entry" : `${count} entries`}</span>
          ) : null}
        </h1>
        <span className="flex-1" />
        <Key icon={<CodeIcon className="size-4" />} title="What the API sends" onClick={() => void navigate({ to: "/c/$collection/api", params: { collection } })}>
          API
        </Key>
        {newEntry}
      </PageBar>
      <Filters entity={entity} params={params} onChange={(patch, options) => update(patch, options)} />
      <BulkBar
        collection={collection}
        entity={entity}
        selected={chosen}
        onFinished={() => {
          setSelected(new Set())
          void queryClient.invalidateQueries({ queryKey: ["list", collection] })
        }}
      />
      {rows.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2 p-pad">
          <p className="text-danger">{rows.error instanceof Error ? rows.error.message : "The list could not be loaded."}</p>
          <Key onClick={() => void rows.refetch()}>Try again</Key>
        </div>
      ) : !rows.isSuccess ? (
        <p role="status" className="p-pad text-muted">
          Loading entries
        </p>
      ) : empty ? (
        filtered ? (
          <div className="flex flex-col items-start gap-2 p-pad">
            <p className="font-semibold">Nothing matches these filters</p>
            <Key onClick={clearFilters}>Clear filters</Key>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2 p-pad">
            <p className="font-semibold">No entries yet</p>
          </div>
        )
      ) : (
        <div aria-busy={rows.isPlaceholderData} className={rows.isPlaceholderData ? "opacity-60" : undefined}>
          <EntryTable
            collection={collection}
            entity={entity}
            entries={entries}
            params={params}
            selected={selected}
            onSelect={(id, on) =>
              setSelected((previous) => {
                const next = new Set(previous)
                if (on) next.add(id)
                else next.delete(id)
                return next
              })
            }
            onSelectAll={(on) => setSelected(on ? new Set(entries.map((entry) => entry.id)) : new Set())}
            onSort={sortBy}
            onOpen={openEditor}
          />
        </div>
      )}
      {entries.length > 0 && count !== undefined ? (
        <div className="mt-auto flex items-center justify-between px-pad py-2.5 text-sm text-muted">
          <span>{`${first} to ${first + entries.length - 1} of ${count}`}</span>
          <span className="flex gap-1.5">
            <Key size="sm" aria-label="Previous page" disabled={page <= 1} icon={<CaretLeftIcon className="size-4" />} onClick={() => update({ page: page - 1 || undefined })} />
            <Key size="sm" aria-label="Next page" disabled={first + entries.length > count} icon={<CaretRightIcon className="size-4" />} onClick={() => update({ page: page + 1 })} />
          </span>
        </div>
      ) : null}
    </div>
  )
}
