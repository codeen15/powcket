import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Key } from "../components/Key.tsx"
import type { Upload, UploadQueue } from "./uploads.ts"

/** The uploads that aren't done, with their progress. Takes no space when there are none. */
export function Uploads({ queue }: { queue: UploadQueue }) {
  const uploads = useSyncExternalStore(queue.subscribe, queue.getSnapshot)
  const before = useRef<readonly Upload[]>(uploads)
  const dismissed = useRef(new Set<string>())
  const [news, setNews] = useState("")

  // Progress would flood a screen reader, so only the end of an upload is announced.
  useEffect(() => {
    const said: string[] = []
    for (const old of before.current) {
      const now = uploads.find((upload) => upload.key === old.key)
      if (!now && !dismissed.current.has(old.key)) said.push(`${old.name} is uploaded.`)
      if (now?.state === "failed" && old.state !== "failed") said.push(`${now.name} could not be uploaded.`)
    }
    before.current = uploads
    if (said.length > 0) setNews(said.join(" "))
  }, [uploads])

  function dismiss(key: string) {
    dismissed.current.add(key)
    queue.dismiss(key)
  }

  return (
    <>
      <p role="status" className="sr-only">
        {news}
      </p>
      {uploads.length > 0 ? (
        <ul aria-label="Uploads" className="flex flex-col gap-1">
          {uploads.map(({ key, name, state, progress, error }) => (
            <li key={key} className="flex items-center gap-2 rounded-sm border border-solid border-line bg-surface-2 px-2 py-1.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm">{name}</span>
                {state === "failed" ? (
                  <span className="text-sm text-danger">{error}</span>
                ) : (
                  <div
                    role="progressbar"
                    aria-label={name}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress * 100)}
                    className="h-1 overflow-hidden rounded-full bg-surface-3"
                  >
                    <div className="h-full bg-accent-edge" style={{ width: `${progress * 100}%` }} />
                  </div>
                )}
              </div>
              {state === "failed" ? (
                <Key size="sm" aria-label={`Retry ${name}`} onClick={() => queue.retry(key)}>
                  Retry
                </Key>
              ) : null}
              <Key size="sm" variant="ghost" aria-label={`${state === "failed" ? "Dismiss" : "Cancel"} ${name}`} onClick={() => dismiss(key)}>
                {state === "failed" ? "Dismiss" : "Cancel"}
              </Key>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}
