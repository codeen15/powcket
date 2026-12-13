import { useEffect, useState, type DragEvent, type ReactNode } from "react"

const hasFiles = (data: DataTransfer | null) => data?.types.includes("Files") ?? false

/** Takes files that are dropped on its children. There has to be a button that does the same. */
export function DropArea({ onFiles, label, className, children }: { onFiles(files: File[]): void; label: string; className?: string; children: ReactNode }) {
  const [over, setOver] = useState(false)

  // A file dropped just outside would open in place of the admin, and unsaved work with it.
  useEffect(() => {
    const keepPage = (event: globalThis.DragEvent) => {
      if (hasFiles(event.dataTransfer)) event.preventDefault()
    }
    window.addEventListener("dragover", keepPage)
    window.addEventListener("drop", keepPage)
    return () => {
      window.removeEventListener("dragover", keepPage)
      window.removeEventListener("drop", keepPage)
    }
  }, [])

  /** Whether this drag is for this area. Anything but files is left to the inputs inside, and to the areas around it. */
  function take(event: DragEvent): boolean {
    if (!hasFiles(event.dataTransfer)) return false
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  return (
    <div
      className={`relative ${className ?? ""}`}
      onDragEnter={(event) => take(event) && setOver(true)}
      onDragOver={take}
      onDragLeave={(event) => {
        if (take(event) && !event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(event) => {
        if (!take(event)) return
        setOver(false)
        const files = [...event.dataTransfer.items].flatMap((item) => {
          const file = item.webkitGetAsEntry()?.isDirectory ? null : item.getAsFile()
          return file ? [file] : []
        })
        if (files.length > 0) onFiles(files)
      }}
    >
      {children}
      {over ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-md border-2 border-dashed border-focus bg-surface/90 p-2 text-center font-semibold">
          {label}
        </div>
      ) : null}
    </div>
  )
}
