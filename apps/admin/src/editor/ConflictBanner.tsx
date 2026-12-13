import type { UpdatedBy } from "@powcket/schema"
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning"
import { Key } from "../components/Key.tsx"

/**
 * The sentence for who saved the newer version. The same person in another tab is told so, not named like a stranger.
 * A save that found it can overwrite; a publish that found it can only reload, so nothing is published unseen.
 */
export function conflictWords(by: UpdatedBy | null, me: string | undefined, from: "save" | "publish" = "save"): string {
  const mine = by?.kind === "user" && me !== undefined && by.name === me
  const who = by === null ? "Someone" : by.kind === "token" ? `The token ${by.name}` : by.name
  if (from === "publish") {
    if (mine) return "You saved this entry in another tab after your last save here. Reload to see that version before publishing."
    return `${who} saved this entry after your last save. Reload to see their version before publishing.`
  }
  if (mine) return "You saved this entry in another tab. Reload to see that version, or overwrite it with this one."
  return `${who} saved this entry while you were editing. Reload to see their version, or overwrite it with yours.`
}

/** Shown when someone saved this entry since it was loaded. Saving waits until the person chooses. */
export function ConflictBanner({
  by,
  me,
  from,
  busy,
  onReload,
  onOverwrite,
}: {
  by: UpdatedBy | null
  me: string | undefined
  /** Whether a save or a publish found the newer version. After a publish there is only Reload. */
  from: "save" | "publish"
  busy: boolean
  onReload(): void
  onOverwrite(): void
}) {
  return (
    <div role="alert" className="flex items-center gap-3 border-b border-solid border-line bg-warn-soft px-pad py-2 text-warn-text">
      <WarningIcon aria-hidden="true" weight="bold" className="size-4 shrink-0" />
      <p className="flex-1">{conflictWords(by, me, from)}</p>
      <Key size="sm" disabled={busy} onClick={onReload}>
        Reload
      </Key>
      {from === "save" ? (
        <Key size="sm" disabled={busy} onClick={onOverwrite}>
          Overwrite
        </Key>
      ) : null}
    </div>
  )
}
