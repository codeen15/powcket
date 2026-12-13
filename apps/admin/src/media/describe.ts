import type { MediaItem } from "../api/files.ts"

const TYPES: Record<string, string> = {
  "image/jpeg": "JPEG",
  "image/svg+xml": "SVG",
  "application/pdf": "PDF",
  "video/quicktime": "MOV",
  "audio/mpeg": "MP3",
  "text/plain": "Text",
}

/** What a file is in a few words, such as "JPEG, 2.1 MB, 3000 × 2000". */
export function describeFile(file: MediaItem): string {
  const extension = /\.([^.]{1,10})$/.exec(file.name)?.[1]?.toUpperCase()
  const type = TYPES[file.type] ?? extension ?? "File"
  const size = file.width !== null && file.height !== null ? [`${file.width} × ${file.height}`] : []
  return [type, formatBytes(file.size), ...size].join(", ")
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? "1 byte" : `${bytes} bytes`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${Number((bytes / 1024 / 1024).toFixed(1))} MB`
}

/** A warning about an image that visitors won't see, or null. */
export function unseenWarning(file: MediaItem): string | null {
  return file.type === "image/heic" || file.type === "image/tiff" ? "Most browsers can't show this image. Convert it to JPEG first." : null
}
