import { useId, useState } from "react"
import type { Kind, MediaItem } from "../api/files.ts"
import { Key } from "../components/Key.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { DropArea } from "./DropArea.tsx"
import { FileGrid } from "./FileGrid.tsx"
import { UploadButton } from "./UploadButton.tsx"
import { Uploads } from "./Uploads.tsx"
import { useFileUpload } from "./useFileUpload.ts"

/** A dialog to choose one file from the library, or to upload it. Render it to open it. */
export function FilePicker({ selectedId, onPick, onClose }: { selectedId: string | null; onPick(file: MediaItem): void; onClose(): void }) {
  const headingId = useId()
  const [search, setSearch] = useState<string>()
  const [kind, setKind] = useState<Kind>()
  const { queue, upload } = useFileUpload(pick)

  function pick(file: MediaItem) {
    onPick(file)
    onClose()
  }

  return (
    <Dialog labelledBy={headingId} onClose={onClose} className="max-w-200">
      <DropArea onFiles={([file]) => upload(file!)} label="Drop a file to upload and choose it" className="flex min-h-0 flex-col gap-3">
        <div className="flex items-center gap-2">
          <h2 id={headingId} className="flex-1 text-lg font-semibold">
            Choose a file
          </h2>
          <UploadButton onFiles={([file]) => upload(file!)} />
          <Key onClick={onClose}>Cancel</Key>
        </div>
        <Uploads queue={queue} />
        {/* The padding leaves room for the focus ring, which would be cut off at the edge. */}
        <div className="-m-1 h-[60vh] overflow-y-auto p-1">
          <FileGrid search={search} kind={kind} onSearch={setSearch} onKind={setKind} selectedId={selectedId} onSelect={pick} />
        </div>
      </DropArea>
    </Dialog>
  )
}
