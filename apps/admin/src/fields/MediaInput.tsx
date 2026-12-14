import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { ApiFailure } from "../api/client.ts"
import { getFile, type MediaItem } from "../api/files.ts"
import { Key } from "../components/Key.tsx"
import { describeFile, unseenWarning } from "../media/describe.ts"
import { DropArea } from "../media/DropArea.tsx"
import { FilePreview } from "../media/FilePreview.tsx"
import { UploadButton } from "../media/UploadButton.tsx"
import { Uploads } from "../media/Uploads.tsx"
import { useFileUpload } from "../media/useFileUpload.ts"
import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"
import { LoadBoundary, LoadFailedNotice } from "./LoadFailed.tsx"

// Fetched when it is first opened, so the main bundle stays small.
const FilePicker = lazy(() => import("../media/FilePicker.tsx").then((module) => ({ default: module.FilePicker })))

/** One media field. The value is `{ id }` of a file, or null. It changes only once an upload is done. */
export function MediaInput({ name, field, value, onChange, issues }: FieldProps<{ id: string } | null | undefined>) {
  const id = value?.id ?? null
  const queryClient = useQueryClient()
  const [picking, setPicking] = useState(false)
  const group = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)

  /** What the field held when the upload started. If that changed since, the person chose something else. */
  const replacing = useRef<string | null>(null)
  const { queue, upload, cancel } = useFileUpload((file) => {
    if (id === replacing.current) set(file)
  })
  function start(file: File | undefined) {
    if (!file) return
    replacing.current = id
    upload(file)
  }

  function set(file: MediaItem | null) {
    // The button that was pressed may be gone once the new value is drawn.
    refocus.current = picking || (group.current?.contains(document.activeElement) ?? false)
    // Nobody asked for this file yet, so what is known about it is shown at once.
    if (file) queryClient.setQueryData(["file", file.id], (old: object | undefined) => ({ usage: [], ...old, ...file }))
    onChange(file && { id: file.id })
  }
  function choose(file: MediaItem | null) {
    cancel() // the last thing asked for wins
    set(file)
  }
  useEffect(() => {
    if (!refocus.current || picking) return
    refocus.current = false
    opener.current?.focus()
  })

  const open = (label: string) => (
    <Key ref={opener} size="sm" onClick={() => setPicking(true)}>
      {label}
    </Key>
  )
  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={issues}>
      {({ id: controlId, "aria-describedby": describedBy, "aria-invalid": invalid }, labelId) => (
        // The label's `for` can't reach several buttons, so the group takes the label instead.
        <div ref={group} id={controlId} role="group" aria-labelledby={labelId} aria-describedby={describedBy} aria-invalid={invalid}>
          <DropArea onFiles={([file]) => start(file)} label="Drop a file to use it here" className="flex flex-col gap-2">
            {id === null ? (
              <div className="flex items-center gap-2 rounded-sm border border-dashed border-line-strong p-2">
                {open("Choose a file")}
                <UploadButton size="sm" onFiles={([file]) => start(file)} />
                <span className="text-sm text-muted">or drop it here</span>
              </div>
            ) : (
              <div className="flex items-center gap-3 rounded-sm border border-solid border-line p-2">
                <ChosenFile key={id} id={id} />
                {open("Replace")}
                <Key size="sm" onClick={() => choose(null)}>
                  Remove
                </Key>
              </div>
            )}
            <Uploads queue={queue} />
          </DropArea>
          {picking ? (
            <LoadBoundary fallback={<LoadFailedNotice />}>
              <Suspense fallback={null}>
                <FilePicker selectedId={id} onPick={choose} onClose={() => setPicking(false)} />
              </Suspense>
            </LoadBoundary>
          ) : null}
        </div>
      )}
    </FieldShell>
  )
}

/** What is known about the file that a field holds. */
function ChosenFile({ id }: { id: string }) {
  const { data: file, error, refetch } = useQuery({ queryKey: ["file", id], queryFn: () => getFile(id), retry: false })
  if (error && !file) {
    if (error instanceof ApiFailure && error.status === 404) return <p className="flex-1 text-danger">This file was deleted.</p>
    return (
      <div role="alert" className="flex flex-1 items-center gap-2">
        <p className="text-danger">{error.message}</p>
        <Key size="sm" onClick={() => void refetch()}>
          Try again
        </Key>
      </div>
    )
  }
  if (!file) return <p className="flex-1 text-muted">Loading the file</p>

  const warning = unseenWarning(file)
  return (
    <>
      <FilePreview file={file} size="field" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="truncate font-semibold" title={file.name}>
          {file.name}
        </p>
        <p className="text-sm text-muted">{describeFile(file)}</p>
        {warning ? <p className="text-sm text-warn-text">{warning}</p> : null}
        {file.kind === "image" && file.alt === "" ? (
          <p className="text-sm text-warn-text">
            No alt text yet.{" "}
            <Link to="/media" search={{ file: id }} className="underline">
              Add it in Media
            </Link>
          </p>
        ) : null}
      </div>
    </>
  )
}
