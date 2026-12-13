import type { UpdatedBy } from "@powcket/schema"
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning"
import { Key } from "../components/Key.tsx"

/** The sentence for who saved the newer version. The same person in another tab is told so, not named like a stranger. */
export function conflictWords(by: UpdatedBy | null, me: string | undefined): string {
  if (by?.kind === "user" && me !== undefined && by.name === me)
    return "You saved this entry in another tab. Reload to see that version, or overwrite it with this one."
  const who = by === null ? "Someone" : by.kind === "token" ? `The token ${by.name}` : by.name
  return `${who} saved this entry while you were editing. Reload to see their version, or overwrite it with yours.`
}

/** Shown when someone saved this entry since it was loaded. Saving waits until the person chooses. */
export function ConflictBanner({
  by,
  me,
  busy,
  onReload,
  onOverwrite,
}: {
  by: UpdatedBy | null
  me: string | undefined
  busy: boolean
  onReload(): void
  onOverwrite(): void
}) {
  return (
    <div role="alert" className="flex items-center gap-3 border-b border-solid border-line bg-warn-soft px-pad py-2 text-warn-text">
      <WarningIcon aria-hidden="true" weight="bold" className="size-4 shrink-0" />
      <p className="flex-1">{conflictWords(by, me)}</p>
      <Key size="sm" disabled={busy} onClick={onReload}>
        Reload
      </Key>
      <Key size="sm" disabled={busy} onClick={onOverwrite}>
        Overwrite
      </Key>
    </div>
  )
}
