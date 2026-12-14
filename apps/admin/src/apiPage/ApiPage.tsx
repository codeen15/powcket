import { useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import type { EntityDef } from "@powcket/schema"
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight"
import { useId, useState } from "react"
import { api } from "../api/client.ts"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { Key } from "../components/Key.tsx"
import { PageBar } from "../components/PageBar.tsx"
import { Switch } from "../components/ui/switch.tsx"
import { labelOf } from "../schema/label.ts"
import { useSchema } from "../schema/useSchema.ts"
import { CodeBlock, codeBox } from "./CodeBlock.tsx"
import { blocksOf, canInclude, curlCode, fieldRow, queryOf, requestPath, sdkCode, systemRows, type ApiTarget, type FieldRow, type Options } from "./describe.ts"

const focusRing = "rounded-sm focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
const STAGES = [
  { label: "Published", drafts: false },
  { label: "Drafts", drafts: true },
]

const collectionRoute = getRouteApi("/shell/c/$collection/api")
const singletonRoute = getRouteApi("/shell/s/$singleton/api")

export function CollectionApi() {
  const { collection } = collectionRoute.useParams()
  return <ApiPage target={{ kind: "collection", name: collection }} entry={collectionRoute.useSearch().entry} />
}

export function SingletonApi() {
  const { singleton } = singletonRoute.useParams()
  return <ApiPage target={{ kind: "singleton", name: singleton }} />
}

/** What the API sends for a type: how to ask for it, the real answer, and what each field in it is. */
function ApiPage({ target, entry }: { target: ApiTarget; /** Only this entry, when opened from one. */ entry?: string | undefined }) {
  const schema = useSchema()
  const entity = target.kind === "collection" ? schema.collections[target.name] : schema.singletons?.[target.name]
  if (!entity) return <p className="p-pad">{`There is no ${target.kind} called ${target.name}.`}</p>
  return <Described key={`${target.kind}/${target.name}/${entry ?? ""}`} target={target} entity={entity} entry={entry} />
}

function Described({ target, entity, entry }: { target: ApiTarget; entity: EntityDef; entry: string | undefined }) {
  const schema = useSchema()
  const stageName = useId()
  const switchLabel = useId()
  const [options, setOptions] = useState<Options>({ drafts: false, included: false })
  const query = queryOf(entity, { kind: target.kind, entry, ...options })
  const blocks = blocksOf(schema, entity)
  const rows = [...systemRows(options.drafts), ...Object.entries(entity.fields).map(([name, field]) => fieldRow(name, field, options, schema))]

  return (
    <div className="flex flex-1 flex-col">
      <PageBar>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-muted">
          <BackLink target={target} entity={entity} />
          <CaretRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {entry !== undefined ? (
            <>
              <Link to="/c/$collection/$id" params={{ collection: target.name, id: entry }} className={`hover:text-text ${focusRing}`}>
                Entry
              </Link>
              <CaretRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
            </>
          ) : null}
          <h1 className="text-lg font-semibold text-text">API</h1>
        </nav>
      </PageBar>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-solid border-line px-pad py-2.5">
        <div role="radiogroup" aria-label="Content" className="flex rounded-sm bg-surface-2 p-0.5 ring-1 ring-inset ring-line">
          {STAGES.map(({ label, drafts }) => (
            <label
              key={label}
              className="flex h-ctl-sm items-center rounded-sm px-2 text-sm text-muted has-checked:bg-surface has-checked:font-semibold has-checked:text-text has-checked:ring-1 has-checked:ring-inset has-checked:ring-line has-focus-visible:outline-solid has-focus-visible:outline-(length:--focus-w) has-focus-visible:outline-focus"
            >
              <input type="radio" name={stageName} checked={options.drafts === drafts} onChange={() => setOptions({ ...options, drafts })} className="sr-only" />
              {label}
            </label>
          ))}
        </div>
        {canInclude(entity) ? (
          <span className="flex items-center gap-2">
            <Switch aria-labelledby={switchLabel} checked={options.included} onCheckedChange={(included) => setOptions({ ...options, included })} />
            <span id={switchLabel}>Include files and linked entries</span>
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-1 items-start gap-6 p-pad min-[1100px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Response
            path={requestPath(target, query)}
            target={target}
            entry={entry}
            drafts={options.drafts}
            onShowDrafts={() => setOptions({ ...options, drafts: true })}
          />
          <section aria-label="Request" className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Request</h2>
            <p className="text-muted">
              {`It needs a token with the ${options.drafts ? "drafts" : "read"} scope, which owners make in Settings. In the SDK, cms is the client that createClient gives you.`}
            </p>
            <CodeBlock title="SDK" what="SDK code" code={sdkCode(target, query)} />
            <CodeBlock title="curl" what="curl command" code={curlCode(window.location.origin, target, query)} />
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby={`${stageName}-fields`} className="flex flex-col gap-3">
            <h2 id={`${stageName}-fields`} className="text-lg font-semibold">
              Fields
            </h2>
            <FieldTable labelledBy={`${stageName}-fields`} rows={rows} />
          </section>
          {blocks.length > 0 ? (
            <section aria-labelledby={`${stageName}-blocks`} className="flex flex-col gap-3">
              <h2 id={`${stageName}-blocks`} className="text-lg font-semibold">
                Blocks
              </h2>
              <p className="text-muted">Every block has an id and a type, which is the name of the block, and then its own fields.</p>
              {blocks.map(({ name, block, usedIn }) => (
                <div key={name} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline gap-2">
                    <h3 id={`${stageName}-block-${name}`} className="font-mono text-sm font-semibold">
                      {name}
                    </h3>
                    <span className="text-sm text-muted">{`in ${usedIn.join(", ")}`}</span>
                  </div>
                  <FieldTable labelledBy={`${stageName}-block-${name}`} rows={Object.entries(block.fields).map(([field, def]) => fieldRow(field, def, options, schema))} />
                </div>
              ))}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function BackLink({ target, entity }: { target: ApiTarget; entity: EntityDef }) {
  const inside = (
    <>
      <EntityIcon kind={target.kind} name={entity.icon} className="size-4 shrink-0" />
      {labelOf(target.name, entity)}
    </>
  )
  const look = `flex items-center gap-1.5 hover:text-text ${focusRing}`
  return target.kind === "collection" ? (
    <Link to="/c/$collection" params={{ collection: target.name }} className={look}>
      {inside}
    </Link>
  ) : (
    <Link to="/s/$singleton" params={{ singleton: target.name }} className={look}>
      {inside}
    </Link>
  )
}

/** Sends the request shown below it, as the person who is logged in, and shows the answer as it came. */
function Response({ path, target, entry, drafts, onShowDrafts }: { path: string; target: ApiTarget; entry: string | undefined; drafts: boolean; onShowDrafts(): void }) {
  const id = useId()
  // Asked again on every visit, because the content may have changed since.
  const answer = useQuery({ queryKey: ["api-page", path], queryFn: () => api<unknown>("GET", path), staleTime: 0 })
  const isEmpty = answer.isSuccess && (answer.data === null || (Array.isArray(answer.data) && answer.data.length === 0))
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold">
        Response
      </h2>
      {answer.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-danger">{answer.error.message}</p>
          <Key onClick={() => void answer.refetch()}>Try again</Key>
        </div>
      ) : !answer.isSuccess ? (
        <p role="status" className="text-muted">
          Loading the response
        </p>
      ) : (
        <>
          <p className="text-muted">
            {isEmpty
              ? nothing({ entry, drafts })
              : target.kind === "collection" && entry === undefined
                ? "The real answer for one entry. A list has more of the same. The SDK gives you what is in data."
                : "The real answer. The SDK gives you what is in data."}
          </p>
          {isEmpty && !drafts ? (
            <Key className="self-start" onClick={onShowDrafts}>
              {entry === undefined && target.kind === "collection" ? "Show drafts" : "Show the draft"}
            </Key>
          ) : null}
          <pre tabIndex={0} role="group" aria-label="Response body" className={`max-h-[60vh] ${codeBox}`}>
            {JSON.stringify({ data: answer.data }, null, 2)}
          </pre>
        </>
      )}
    </section>
  )
}

function nothing({ entry, drafts }: { entry: string | undefined; drafts: boolean }): string {
  if (drafts) return entry === undefined ? "There is nothing here yet." : "This entry doesn't exist. It may have been deleted."
  return entry === undefined ? "Nothing is published yet, so websites get this." : "This entry isn't published, so websites get nothing."
}

const headCell = "border-b border-solid border-line bg-surface-2 px-cell py-1.5 text-left text-sm font-normal text-muted first:rounded-tl-md last:rounded-tr-md"
const bodyCell = "border-b border-solid border-line-soft px-cell py-1.5 align-top group-last:border-b-0"

function FieldTable({ labelledBy, rows }: { labelledBy: string; rows: FieldRow[] }) {
  if (rows.length === 0) return <p className="text-muted">No fields</p>
  return (
    <div className="rounded-md ring-1 ring-inset ring-line">
      <table aria-labelledby={labelledBy} className="w-full table-fixed border-separate border-spacing-0">
        <thead>
          <tr>
            <th scope="col" className={`w-[30%] ${headCell}`}>
              Name
            </th>
            <th scope="col" className={`w-[38%] ${headCell}`}>
              Type
            </th>
            <th scope="col" className={headCell}>
              What it is
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, type, note }) => (
            <tr key={name} className="group">
              <th scope="row" className={`text-left font-mono text-sm font-semibold wrap-anywhere ${bodyCell}`}>
                {name}
              </th>
              <td className={`font-mono text-sm wrap-break-word ${bodyCell}`}>{type}</td>
              <td className={`text-sm text-muted ${bodyCell}`}>{note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
