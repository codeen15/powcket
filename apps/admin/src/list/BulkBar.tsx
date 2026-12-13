import { useQueryClient } from "@tanstack/react-query"
import type { EntityDef } from "@powcket/schema"
import { useState } from "react"
import { ApiFailure } from "../api/client.ts"
import { deleteEntry, publishEntry, unpublishEntry, type Entry, type Target } from "../api/content.ts"
import { Key } from "../components/Key.tsx"
import { titleOf } from "../schema/title.ts"

type Action = "publish" | "unpublish" | "delete"

const verbs: Record<Action, { do: string; done: string }> = {
  publish: { do: "publish", done: "Published" },
  unpublish: { do: "unpublish", done: "Unpublished" },
  delete: { do: "delete", done: "Deleted" },
}

type Result = { action: Action; done: number; failures: string[] }

const entries = (count: number) => (count === 1 ? "1 entry" : `${count} entries`)

/**
 * What can be done to the selected entries. They run one after another, so each failure belongs to one entry,
 * and each publish carries the version the list loaded, so an entry someone else changed since is not published blind.
 */
export function BulkBar({
  collection,
  entity,
  selected,
  onFinished,
}: {
  collection: string
  entity: EntityDef
  selected: Entry[]
  onFinished: () => void
}) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const [running, setRunning] = useState<Action | null>(null)
  const [result, setResult] = useState<Result | null>(null)

  async function run(action: Action) {
    setConfirming(false)
    setResult(null)
    setRunning(action)
    const failures: string[] = []
    let done = 0
    for (const entry of selected) {
      const target: Target = { kind: "collection", name: collection, id: entry.id }
      const name = titleOf(entity, entry) ?? "Untitled"
      try {
        if (action === "publish") await publishEntry(target, entry.version)
        else if (action === "unpublish") await unpublishEntry(target)
        else await deleteEntry(collection, entry.id)
        done++
      } catch (error) {
        if (error instanceof ApiFailure && error.code === "stale") failures.push(`${name}: changed by someone else. Open it to check.`)
        else failures.push(`${name}: ${error instanceof Error ? error.message : "something went wrong"}`)
      }
    }
    setRunning(null)
    setResult({ action, done, failures })
    onFinished()
    await queryClient.invalidateQueries({ queryKey: ["list", collection] })
  }

  const busy = running !== null
  return (
    <>
      {selected.length > 0 ? (
        <div className="flex items-center gap-2 border-y border-solid border-line bg-surface-2 px-pad py-1.5">
          <span className="font-semibold">{selected.length} selected</span>
          {confirming ? (
            <div role="alertdialog" aria-label="Confirm delete" className="flex items-center gap-2">
              <span>{`Delete ${entries(selected.length)}? This can't be undone.`}</span>
              <Key variant="danger" size="sm" onClick={() => void run("delete")} aria-label={`Delete ${entries(selected.length)}`}>
                Delete
              </Key>
              <Key size="sm" autoFocus onClick={() => setConfirming(false)}>
                Cancel
              </Key>
            </div>
          ) : (
            <>
              <Key size="sm" disabled={busy} onClick={() => void run("publish")}>
                Publish
              </Key>
              <Key size="sm" disabled={busy} onClick={() => void run("unpublish")}>
                Unpublish
              </Key>
              <Key size="sm" variant="danger" disabled={busy} onClick={() => setConfirming(true)}>
                Delete
              </Key>
            </>
          )}
        </div>
      ) : null}
      {result ? (
        <div role="status" className="flex items-start gap-2 border-b border-solid border-line px-pad py-2">
          <div className="flex-1">
            {result.done > 0 ? <p>{`${verbs[result.action].done} ${entries(result.done)}.`}</p> : null}
            {result.failures.length > 0 ? (
              <>
                <p className="text-danger">{`Could not ${verbs[result.action].do} ${entries(result.failures.length)}:`}</p>
                <ul className="list-disc pl-5">
                  {result.failures.map((failure, i) => (
                    <li key={i}>{failure}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
          <Key variant="ghost" size="sm" onClick={() => setResult(null)}>
            Dismiss
          </Key>
        </div>
      ) : null}
    </>
  )
}
