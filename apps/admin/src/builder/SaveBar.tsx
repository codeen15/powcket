import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check"
import { useId } from "react"
import { Key } from "../components/Key.tsx"

/**
 * The bar under the builder while there are unsaved changes: how many, Discard and Save changes. When Save can't be
 * used, the reason shows beside it. Once a save is done, "Saved" shows in its place until the next change.
 */
export function SaveBar({
  count,
  saved,
  blockedBy,
  busy,
  onDiscard,
  onSave,
}: {
  count: number
  /** True right after a save, until the next change. */
  saved: boolean
  /** Why Save can't be used now, or null. */
  blockedBy: string | null
  /** True while the change is checked or saved. */
  busy: boolean
  onDiscard(): void
  onSave(): void
}) {
  const reason = useId()
  return (
    <>
      {/* Always on the page, so "Saved" is read out when it appears */}
      <p role="status" data-saved tabIndex={-1} className={saved && count === 0 ? statusLook : "sr-only"}>
        {saved && count === 0 ? (
          <>
            <CheckIcon aria-hidden="true" weight="bold" className="size-3.5 text-ok" />
            Saved
          </>
        ) : null}
      </p>
      {count > 0 ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-solid border-line bg-surface px-pad py-2.5">
          <p className="font-semibold">{count === 1 ? "1 unsaved change" : `${count} unsaved changes`}</p>
          {blockedBy ? (
            <p id={reason} className="text-sm text-muted">
              {blockedBy}
            </p>
          ) : null}
          <div className="ml-auto flex gap-2">
            <Key disabled={busy} onClick={onDiscard}>
              Discard
            </Key>
            <Key
              variant="primary"
              disabled={busy || blockedBy !== null}
              aria-describedby={blockedBy ? reason : undefined}
              onClick={onSave}
            >
              Save changes
            </Key>
          </div>
        </div>
      ) : null}
    </>
  )
}

const statusLook =
  "flex items-center gap-1.5 border-t border-solid border-line bg-surface px-pad py-2.5 text-sm " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
