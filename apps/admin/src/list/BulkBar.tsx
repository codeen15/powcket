import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { EntityDef } from "@powcket/schema"
import { useState, type ReactNode } from "react"
import { ApiFailure } from "../api/client.ts"
import { deleteEntry, publishEntry, unpublishEntry, type Entry, type Target } from "../api/content.ts"
import { RELEASES_KEY, addToRelease, releaseRefsQuery, type ReleaseAction } from "../api/releases.ts"
import { Confirm } from "../components/Confirm.tsx"
import { Key } from "../components/Key.tsx"
import { ReleasePicker, releaseIdOf, type PickedRelease } from "../releases/ReleasePicker.tsx"
import { titleOf } from "../schema/title.ts"

type Action = "publish" | "unpublish" | "delete"

const verbs: Record<Action, { do: string; done: string }> = {
  publish: { do: "publish", done: "Published" },
  unpublish: { do: "unpublish", done: "Unpublished" },
  delete: { do: "delete", done: "Deleted" },
}

/** `done` and `do` are the words around "3 entries" in "Published 3 entries." and "Could not publish 3 entries:". */
type Result = { done: number; failures: string[]; words: { do: string; done: string; to?: string } }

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
  const [confirming, setConfirming] = useState<Action | null>(null)
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  /** Why a new release couldn't be made. */
  const [pickFailure, setPickFailure] = useState<Error | null>(null)
  const [result, setResult] = useState<Result | null>(null)

  const refs = useQuery({ ...releaseRefsQuery(collection), enabled: selected.length > 0, refetchInterval: 15_000 })
  const nameOf = (entry: Entry) => titleOf(entity, entry) ?? "Untitled"
  /** The selected entries that are in a release, with that release. */
  const inReleases = selected.flatMap((entry) => {
    const ref = refs.data?.find(({ entryId }) => entryId === entry.id)
    return ref ? [{ id: entry.id, name: nameOf(entry), release: ref.release }] : []
  })

  async function runEach(words: Result["words"], work: (entry: Entry) => Promise<unknown>) {
    setResult(null)
    setBusy(true)
    const failures: string[] = []
    let done = 0
    for (const entry of selected) {
      try {
        await work(entry)
        done++
      } catch (error) {
        if (error instanceof ApiFailure && error.code === "stale") failures.push(`${nameOf(entry)}: changed by someone else. Open it to check.`)
        else failures.push(`${nameOf(entry)}: ${error instanceof Error ? error.message : "something went wrong"}`)
      }
    }
    setBusy(false)
    setResult({ words, done, failures })
    onFinished()
    void queryClient.invalidateQueries({ queryKey: RELEASES_KEY })
    await queryClient.invalidateQueries({ queryKey: ["list", collection] })
  }

  function run(action: Action) {
    setConfirming(null)
    void runEach(verbs[action], (entry) => {
      const target: Target = { kind: "collection", name: collection, id: entry.id }
      if (action === "publish") return publishEntry(target, entry.version)
      return action === "unpublish" ? unpublishEntry(target) : deleteEntry(collection, entry.id)
    })
  }

  async function add(picked: PickedRelease, action: ReleaseAction) {
    setPickFailure(null)
    setBusy(true)
    let id: string
    try {
      id = await releaseIdOf(picked)
    } catch (error) {
      setBusy(false)
      return setPickFailure(error as Error)
    }
    setPicking(false)
    await runEach({ do: "add", done: "Added", to: ` to ${picked.name}` }, (entry) => addToRelease(id, { type: collection, id: entry.id, action }))
  }

  /** Deleting always asks. Publishing and unpublishing only ask when an entry would leave its release. */
  const ask = (action: Action) => (action === "delete" || inReleases.length > 0 ? setConfirming(action) : run(action))
  const list = (lines: { id: string; text: string }[]): ReactNode =>
    lines.length === 0 ? null : (
      <ul className="max-h-60 list-disc overflow-y-auto pl-5">
        {lines.map(({ id, text }) => (
          <li key={id}>{text}</li>
        ))}
      </ul>
    )

  return (
    <>
      {selected.length > 0 ? (
        <div className="flex items-center gap-2 border-y border-solid border-line bg-surface-2 px-pad py-1.5">
          <span className="font-semibold">{selected.length} selected</span>
          {confirming === "delete" && inReleases.length === 0 ? (
            <div role="alertdialog" aria-label="Confirm delete" className="flex items-center gap-2">
              <span>{`Delete ${entries(selected.length)}? This can't be undone.`}</span>
              <Key variant="danger" size="sm" onClick={() => run("delete")} aria-label={`Delete ${entries(selected.length)}`}>
                Delete
              </Key>
              <Key size="sm" autoFocus onClick={() => setConfirming(null)}>
                Cancel
              </Key>
            </div>
          ) : (
            <>
              <Key size="sm" disabled={busy} onClick={() => ask("publish")}>
                Publish
              </Key>
              <Key size="sm" disabled={busy} onClick={() => ask("unpublish")}>
                Unpublish
              </Key>
              <Key
                size="sm"
                disabled={busy}
                onClick={() => {
                  setPickFailure(null)
                  setPicking(true)
                }}
              >
                Add to release…
              </Key>
              <Key size="sm" variant="danger" disabled={busy} onClick={() => ask("delete")}>
                Delete
              </Key>
            </>
          )}
        </div>
      ) : null}
      {confirming !== null && inReleases.length > 0 && selected.length > 0 ? (
        <Confirm
          title={confirming === "delete" ? `Delete ${entries(selected.length)}? This can't be undone.` : `${confirming === "publish" ? "Publish" : "Unpublish"} ${entries(selected.length)} now?`}
          action={confirming === "delete" ? "Delete" : confirming === "publish" ? "Publish" : "Unpublish"}
          danger={confirming === "delete"}
          onConfirm={() => run(confirming)}
          onCancel={() => setConfirming(null)}
        >
          {list(inReleases.map(({ id, name, release }) => ({ id, text: `${name} leaves ${release.name}.` })))}
        </Confirm>
      ) : null}
      {picking && selected.length > 0 ? (
        <ReleasePicker
          title={`Add ${entries(selected.length)} to a release`}
          live={selected.every((entry) => entry.publishedVersion !== null)}
          busy={busy}
          failure={pickFailure}
          note={(picked) =>
            list(
              inReleases
                .filter(({ release }) => release.id !== picked.id)
                .map(({ id, name, release }) => ({ id, text: `${name} is in ${release.name}, and moves to ${picked.id === undefined ? "the new release" : picked.name}.` })),
            )
          }
          onPick={(picked, action) => void add(picked, action)}
          onCancel={() => setPicking(false)}
        />
      ) : null}
      {result ? (
        <div role="status" className="flex items-start gap-2 border-b border-solid border-line px-pad py-2">
          <div className="flex-1">
            {result.done > 0 ? <p>{`${result.words.done} ${entries(result.done)}${result.words.to ?? ""}.`}</p> : null}
            {result.failures.length > 0 ? (
              <>
                <p className="text-danger">{`Could not ${result.words.do} ${entries(result.failures.length)}:`}</p>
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
