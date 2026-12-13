import { FileIcon } from "@phosphor-icons/react/dist/csr/File"
import { FileTextIcon } from "@phosphor-icons/react/dist/csr/FileText"
import { FileVideoIcon } from "@phosphor-icons/react/dist/csr/FileVideo"
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image"
import { useState } from "react"
import type { MediaItem } from "../api/files.ts"
import { unseenWarning } from "./describe.ts"

/** An image of this many bytes or more is only shown if it has a preview, so a page of photos stays light. */
const MAX_ORIGINAL = 1024 * 1024

const icons = { image: ImageIcon, video: FileVideoIcon, document: FileTextIcon, other: FileIcon }
const boxes = { grid: "aspect-square w-full", field: "size-16 shrink-0", large: "aspect-4/3 w-full" }

/** A picture of a file, or an icon of its kind. The name has to be next to it. */
export function FilePreview({ file, size }: { file: MediaItem; size: "grid" | "field" | "large" }) {
  const [broken, setBroken] = useState<string | null>(null)
  const original = file.kind === "image" && file.size < MAX_ORIGINAL ? file.path : null
  const source = unseenWarning(file) ? null : (file.thumbnailPath ?? original)
  const Icon = icons[file.kind]
  return (
    <div className={`flex items-center justify-center overflow-hidden rounded-sm bg-surface-2 text-muted ${boxes[size]}`}>
      {source !== null && source !== broken ? (
        <img src={source} alt={size === "large" ? file.alt : ""} loading="lazy" decoding="async" className="size-full object-contain" onError={() => setBroken(source)} />
      ) : (
        <Icon aria-hidden="true" className={size === "field" ? "size-6" : "size-10"} />
      )}
    </div>
  )
}
