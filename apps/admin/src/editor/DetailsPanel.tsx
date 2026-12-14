import type { ReactNode } from "react"
import { CodeIcon } from "@phosphor-icons/react/dist/csr/Code"
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack"
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash"
import { UploadSimpleIcon } from "@phosphor-icons/react/dist/csr/UploadSimple"
import type { Entry } from "../api/content.ts"
import { Key } from "../components/Key.tsx"
import { StatusLabel } from "../components/StatusLabel.tsx"
import { formatDay, formatUpdated } from "../format/updated.ts"
import type { Status } from "../schema/status.ts"

function sentence(status: Status, entry: Entry | null): string {
  if (status === "draft") return "Not published yet. Only people who can log in see it."
  if (status === "published") return "Visitors see this version."
  const from = entry?.publishedAt ? formatDay(entry.publishedAt) : "the last publish"
  return `Visitors see the version from ${from}. Your changes stay in the draft until you publish.`
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{term}</dt>
      <dd>{children}</dd>
    </>
  )
}

/** The status in words, what can be done about it, and when the entry was made, published and saved. */
export function DetailsPanel({
  entry,
  status,
  me,
  publish,
  addToRelease,
  canDelete,
  onShowApi,
  onUnpublish,
  onDelete,
  busy,
}: {
  entry: Entry | null
  status: Status
  me: string | undefined
  publish: { label: string; disabled: boolean; onClick(): void }
  /** Null when the entry is in a release. */
  addToRelease: { disabled: boolean; onClick(): void } | null
  canDelete: boolean
  onShowApi(): void
  onUnpublish(): void
  onDelete(): void
  busy: boolean
}) {
  const by = entry?.updatedBy
  const who = by ? (by.kind === "user" && by.name === me ? "you" : by.name) : null
  return (
    <aside aria-label="Details" className="flex w-62 shrink-0 flex-col gap-4 border-l border-solid border-line p-4">
      <div className="flex flex-col gap-2.5 rounded-md bg-surface-2 p-3 ring-1 ring-inset ring-line">
        <h2 className="font-semibold">
          <StatusLabel status={status} />
        </h2>
        <p className="text-muted">{sentence(status, entry)}</p>
        <Key variant="primary" icon={<UploadSimpleIcon className="size-4" />} disabled={publish.disabled} title={publish.label} onClick={publish.onClick}>
          <span className="min-w-0 truncate">{publish.label}</span>
        </Key>
        {addToRelease ? (
          <Key icon={<StackIcon className="size-4" />} {...addToRelease}>
            Add to release…
          </Key>
        ) : null}
        {entry?.publishedVersion != null ? (
          <Key disabled={busy} onClick={onUnpublish}>
            Unpublish
          </Key>
        ) : null}
      </div>
      {entry ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          <Row term="Created">{formatUpdated(entry.createdAt)}</Row>
          <Row term="Published">{entry.publishedAt ? formatUpdated(entry.publishedAt) : "Not yet"}</Row>
          <Row term="Last saved">
            {formatUpdated(entry.updatedAt)}
            {who ? <span className="block text-muted">{`by ${who}`}</span> : null}
          </Row>
          <Row term="Version">{entry.version}</Row>
        </dl>
      ) : null}
      {entry ? (
        <Key icon={<CodeIcon className="size-4" />} onClick={onShowApi}>
          API response
        </Key>
      ) : null}
      {canDelete ? (
        <Key variant="danger" className="mt-auto" disabled={busy} icon={<TrashIcon className="size-4" />} onClick={onDelete}>
          Delete entry
        </Key>
      ) : null}
    </aside>
  )
}
