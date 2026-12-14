import { useQueryClient } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useEffect, useRef } from "react"
import { PageBar } from "../components/PageBar.tsx"
import type { MediaSearch } from "../routes/media.tsx"
import { DropArea } from "./DropArea.tsx"
import { FileDetails } from "./FileDetails.tsx"
import { FileGrid, useFiles } from "./FileGrid.tsx"
import { UploadButton } from "./UploadButton.tsx"
import { Uploads } from "./Uploads.tsx"
import { createUploadQueue } from "./uploads.ts"

// Outside the page, so uploads go on while the person does something else, and are still here when they come back.
const queue = createUploadQueue()
window.addEventListener("beforeunload", (event) => {
  if (queue.getSnapshot().some((upload) => upload.state !== "failed")) event.preventDefault()
})

export function MediaPage() {
  const { search, kind, file } = useSearch({ from: "/shell/media" })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const heading = useRef<HTMLHeadingElement>(null)
  const { total } = useFiles({ search, kind })

  // Closing the details takes the focused button away. Start again at the top instead of nowhere.
  useEffect(() => {
    if (file === undefined) return
    return () => {
      if (document.activeElement === document.body) heading.current?.focus()
    }
  }, [file])

  /** Sets values in the address, or with undefined removes them. */
  function update(change: MediaSearch, replace = false) {
    void navigate({ to: "/media", replace, search: (old) => ({ ...old, ...change }) })
  }

  function upload(files: File[]) {
    for (const sent of queue.add(files))
      void sent.then(
        () => queryClient.invalidateQueries({ queryKey: ["files"] }),
        () => {}, // cancelled
      )
  }

  const filtered = search !== undefined || kind !== undefined
  return (
    <DropArea onFiles={upload} label="Drop files to upload them" className="flex flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageBar>
          <h1 ref={heading} tabIndex={-1} className="flex items-baseline gap-2 text-xl font-bold outline-none">
            Media
            {total !== undefined ? (
              <span className="text-sm font-normal text-muted">{filtered ? `${total} matching` : total === 1 ? "1 file" : `${total} files`}</span>
            ) : null}
          </h1>
          <span className="flex-1" />
          <UploadButton variant="primary" multiple onFiles={upload} />
        </PageBar>
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-pad pt-3">
          <Uploads queue={queue} />
          <FileGrid
            search={search}
            kind={kind}
            onSearch={(search) => update({ search }, true)}
            onKind={(kind) => update({ kind })}
            selectedId={file ?? null}
            onSelect={({ id }) => update({ file: id })}
          />
        </div>
      </div>
      {file !== undefined ? (
        <FileDetails
          key={file}
          id={file}
          onClose={() => update({ file: undefined })}
          onDeleted={() => update({ file: undefined }, true)}
        />
      ) : null}
    </DropArea>
  )
}
