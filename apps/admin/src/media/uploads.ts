import { sendFile, sendThumbnail, type MediaItem } from "../api/files.ts"
import { makeThumbnail } from "./thumbnail.ts"

const AT_ONCE = 3

export type Upload = {
  key: string
  name: string
  state: "waiting" | "sending" | "failed"
  /** From 0 to 1. */
  progress: number
  /** Why it failed, in words for the person uploading. */
  error: string | null
}

export interface UploadQueue {
  /**
   * Uploads files, a few at a time. The answers are in the same order, and each settles when that file does: one that
   * failed waits to be retried, and one that is dismissed rejects with an AbortError.
   */
  add(files: readonly File[]): Promise<MediaItem>[]
  retry(key: string): void
  /** Takes an upload off the list, and stops it if it is being sent. */
  dismiss(key: string): void
  /** The uploads that aren't done. The same array until something changes. */
  getSnapshot(): readonly Upload[]
  subscribe(listener: () => void): () => void
}

type Job = { file: File; stop: AbortController; resolve(item: MediaItem): void; reject(error: unknown): void }

export function createUploadQueue(send: typeof sendFile = sendFile, preview: (file: File) => Promise<Blob | null> = makeThumbnail): UploadQueue {
  const jobs = new Map<string, Job>()
  const listeners = new Set<() => void>()
  let uploads: readonly Upload[] = []

  function set(next: readonly Upload[]): void {
    uploads = next
    for (const listener of [...listeners]) listener()
  }
  const change = (key: string, values: Partial<Upload>) => set(uploads.map((upload) => (upload.key === key ? { ...upload, ...values } : upload)))
  const remove = (key: string) => {
    jobs.delete(key)
    set(uploads.filter((upload) => upload.key !== key))
  }

  function startNext(): void {
    while (uploads.filter((upload) => upload.state === "sending").length < AT_ONCE) {
      const next = uploads.find((upload) => upload.state === "waiting")
      if (!next) return
      change(next.key, { state: "sending" })
      void run(next.key, jobs.get(next.key)!)
    }
  }

  async function run(key: string, job: Job): Promise<void> {
    const isCurrent = () => jobs.get(key) === job
    try {
      const sent = await send(job.file, {
        signal: job.stop.signal,
        onProgress: (progress) => {
          if (isCurrent()) change(key, { progress })
        },
      })
      const item = isCurrent() ? await withPreview(sent, job.file) : sent
      if (!isCurrent()) return
      remove(key)
      job.resolve(item)
    } catch (error) {
      if (isCurrent()) change(key, { state: "failed", error: error instanceof Error ? error.message : "The upload failed" })
    } finally {
      startNext()
    }
  }

  /** The file is stored by now, so a preview that can't be made or sent is left out. */
  async function withPreview(item: MediaItem, file: File): Promise<MediaItem> {
    try {
      const image = await preview(file)
      return image ? await sendThumbnail(item.id, image) : item
    } catch {
      return item
    }
  }

  return {
    add(files) {
      const added: Upload[] = []
      const promises = files.map((file) => {
        const key = crypto.randomUUID()
        added.push({ key, name: file.name, state: "waiting", progress: 0, error: null })
        const promise = new Promise<MediaItem>((resolve, reject) => jobs.set(key, { file, stop: new AbortController(), resolve, reject }))
        promise.catch(() => {}) // dismissing one isn't an error for a caller that doesn't wait
        return promise
      })
      set([...uploads, ...added])
      startNext()
      return promises
    },
    retry(key) {
      const isFailed = uploads.some((upload) => upload.key === key && upload.state === "failed")
      if (!isFailed) return
      change(key, { state: "waiting", progress: 0, error: null })
      startNext()
    },
    dismiss(key) {
      const job = jobs.get(key)
      if (!job) return
      remove(key)
      job.stop.abort()
      job.reject(new DOMException("The upload was cancelled", "AbortError"))
      startNext()
    },
    getSnapshot: () => uploads,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

let pending = 0

/** Counts an upload whose file isn't in its entry yet, until it is done or cancelled. One that failed still counts. */
export function trackUpload(upload: Promise<unknown>): void {
  const settled = () => void pending--
  pending++
  upload.then(settled, settled)
}

/** How many uploads the open entry still waits for. */
export const pendingUploads = (): number => pending
