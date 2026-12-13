import { useEffect, useRef, useState } from "react"
import type { MediaItem } from "../api/files.ts"
import { createUploadQueue, trackUpload, type UploadQueue } from "./uploads.ts"

/** Uploads one file at a time for a place that holds one file. A newer upload, or taking the place away, cancels it. */
export function useFileUpload(onDone: (file: MediaItem) => void): { queue: UploadQueue; upload(file: File): void; cancel(): void } {
  const [queue] = useState(() => createUploadQueue())
  // The newest one, because what it changes may have moved during the upload.
  const done = useRef(onDone)
  useEffect(() => void (done.current = onDone))

  const cancel = () => {
    for (const { key } of queue.getSnapshot()) queue.dismiss(key)
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => cancel, [])

  function upload(file: File) {
    cancel()
    const [sent] = queue.add([file])
    trackUpload(sent!)
    void sent!.then(
      (item) => done.current(item),
      () => {}, // cancelled
    )
  }
  return { queue, upload, cancel }
}
