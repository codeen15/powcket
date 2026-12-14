import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"
import { useEffect, useId, useRef, useState } from "react"
import { ApiFailure } from "../api/client.ts"
import { deleteFile, getFile, setAlt, type MediaItem, type Usage } from "../api/files.ts"
import { Confirm } from "../components/Confirm.tsx"
import { Key } from "../components/Key.tsx"
import { Label } from "../components/ui/label.tsx"
import { Textarea } from "../components/ui/textarea.tsx"
import { formatUpdated } from "../format/updated.ts"
import { typeLabel } from "../schema/label.ts"
import { useSchema } from "../schema/useSchema.ts"
import { describeFile, unseenWarning } from "./describe.ts"
import { FilePreview } from "./FilePreview.tsx"

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong")

/** Everything about one file, and what can be done with it. */
export function FileDetails({ id, onClose, onDeleted }: { id: string; onClose(): void; onDeleted(): void }) {
  const query = useQuery({ queryKey: ["file", id], queryFn: () => getFile(id), staleTime: 0, retry: false })
  const missing = query.error instanceof ApiFailure && query.error.status === 404
  return (
    <aside aria-label="File details" className="flex w-62 shrink-0 flex-col gap-4 border-l border-solid border-line p-4">
      <Key variant="ghost" size="sm" className="-mb-2 self-end" aria-label="Close" icon={<XIcon className="size-4" />} onClick={onClose} />
      {missing ? (
        <p>This file was deleted.</p>
      ) : query.data ? (
        <Details key={id} file={query.data} onDeleted={onDeleted} />
      ) : query.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-danger">{query.error.message}</p>
          <Key onClick={() => void query.refetch()}>Try again</Key>
        </div>
      ) : (
        <p role="status" className="text-muted">
          Loading the file
        </p>
      )}
    </aside>
  )
}

function Details({ file, onDeleted }: { file: MediaItem & { usage: Usage[] }; onDeleted(): void }) {
  const warning = unseenWarning(file)
  const [said, setSaid] = useState<"copied" | "refused" | null>(null)

  async function copy() {
    try {
      // Missing on a page that isn't secure, and the browser can refuse.
      await navigator.clipboard.writeText(file.url)
      setSaid("copied")
    } catch {
      setSaid("refused")
    }
  }

  return (
    <>
      <FilePreview file={file} size="large" />
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold wrap-anywhere">{file.name}</h2>
        <p className="text-sm text-muted">{describeFile(file)}</p>
        <p className="text-sm text-muted">
          {`Uploaded ${formatUpdated(file.createdAt)}`}
          {file.createdBy ? ` by ${file.createdBy.name}` : null}
        </p>
        {warning ? <p className="text-sm text-warn-text">{warning}</p> : null}
      </div>
      {file.kind === "image" ? <AltText file={file} /> : null}
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">{file.usage.length === 0 ? "Not used in any entry" : `Used in ${count(file.usage)}`}</h3>
        <UsageList usage={file.usage} />
      </div>
      <div className="mt-auto flex flex-col gap-2">
        <p role="status" className="text-sm text-muted wrap-anywhere">
          {said === "copied" ? "Copied" : said === "refused" ? <>Copy it from here: <span className="select-all">{file.url}</span></> : null}
        </p>
        <Key onClick={() => void copy()}>Copy link</Key>
        <DeleteFile file={file} onDeleted={onDeleted} />
      </div>
    </>
  )
}

const count = (usage: Usage[]) => (usage.length === 1 ? "1 entry" : `${usage.length} entries`)

function UsageList({ usage }: { usage: Usage[] }) {
  const schema = useSchema()
  if (usage.length === 0) return null
  return (
    <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto">
      {usage.map(({ entity, kind, id, title }) => (
        <li key={`${entity}/${id}`}>
          <Link
            {...(kind === "collection" ? { to: "/c/$collection/$id", params: { collection: entity, id } } : { to: "/s/$singleton", params: { singleton: entity } })}
            className="underline wrap-anywhere"
          >
            {kind === "singleton" ? typeLabel(schema, entity) : `${typeLabel(schema, entity)}: ${title ?? "Untitled"}`}
          </Link>
        </li>
      ))}
    </ul>
  )
}

function AltText({ file }: { file: MediaItem }) {
  const id = useId()
  const queryClient = useQueryClient()
  // What was typed and isn't saved yet. Without it the box follows the file, which someone else may change.
  const [typed, setTyped] = useState<string | null>(null)
  const [state, setState] = useState<"saving" | "saved" | { error: string } | null>(null)

  const sending = useRef<string | null>(null)

  async function save() {
    if (typed === null || typed === sending.current) return
    if (typed === file.alt) return setTyped(null)
    sending.current = typed
    setState("saving")
    try {
      const saved = await setAlt(file.id, typed)
      queryClient.setQueryData(["file", file.id], (old: object | undefined) => old && { ...old, alt: saved.alt })
      void queryClient.invalidateQueries({ queryKey: ["files"] })
      setTyped((now) => (now === typed ? null : now)) // unless they typed on
      setState("saved")
    } catch (error) {
      setState({ error: messageOf(error) })
    }
    if (sending.current === typed) sending.current = null
  }

  // Going back or to another file doesn't always leave the field first.
  const latest = useRef(save)
  useEffect(() => void (latest.current = save))
  useEffect(() => () => void latest.current(), [])

  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>Alt text</Label>
      <Textarea
        id={id}
        rows={3}
        maxLength={1000}
        value={typed ?? file.alt}
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          setTyped(event.target.value)
          setState(null)
        }}
        onBlur={() => void save()}
      />
      <p id={`${id}-hint`} className="text-sm text-muted">
        Describes the image to people who can't see it.
      </p>
      <p role="status" className={`min-h-5 text-sm ${typeof state === "object" ? "text-danger" : "text-muted"}`}>
        {state === "saving" ? "Saving" : state === "saved" ? "Saved" : state?.error}
      </p>
    </div>
  )
}

function DeleteFile({ file, onDeleted }: { file: MediaItem & { usage: Usage[] }; onDeleted(): void }) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState<Usage[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove(usage: Usage[]) {
    setBusy(true)
    setError(null)
    try {
      await deleteFile(file.id, usage.length > 0)
      setAsking(null)
      onDeleted()
      queryClient.removeQueries({ queryKey: ["file", file.id] })
      void queryClient.invalidateQueries({ queryKey: ["files"] })
    } catch (failure) {
      if (failure instanceof ApiFailure && failure.code === "in_use") setAsking(failure.extra.usage as Usage[]) // used since the dialog opened
      else setError(messageOf(failure))
    }
    setBusy(false)
  }

  const saved = "Visitors may still see saved copies for a while."
  const body = (usage: Usage[]) =>
    usage.length === 0
      ? `This can't be undone. ${saved}`
      : `${count(usage)} ${usage.length === 1 ? "uses this file. It" : "use this file. They"} will be left without it, also on your website. ${saved}`

  return (
    <>
      <Key variant="danger" icon={<TrashIcon className="size-4" />} onClick={() => setAsking(file.usage)}>
        Delete file
      </Key>
      {asking ? (
        <Confirm
          title={`Delete ${file.name}?`}
          body={body(asking)}
          action="Delete file"
          danger
          busy={busy}
          onConfirm={() => void remove(asking)}
          onCancel={() => {
            setAsking(null)
            setError(null)
          }}
        >
          <UsageList usage={asking} />
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
        </Confirm>
      ) : null}
    </>
  )
}
