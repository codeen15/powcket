import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check"
import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle"
import { useEffect, useId, useState } from "react"
import { Key } from "../components/Key.tsx"
import type { AutosaveState } from "./autosave.ts"

/**
 * Whether the latest changes are saved, read out politely as it changes. A wait before saving and the save itself
 * both read "Saving…", so a slug retry does not flicker. "Not saved" opens the error, with Retry beside it when
 * trying again could help. Nothing shows for a new entry before its first change. "Loading…" shows while the
 * entry is loaded again.
 */
export function SaveState({ state, idle, loading = false, onRetry }: { state: AutosaveState; idle: boolean; loading?: boolean; onRetry(): void }) {
  const [open, setOpen] = useState(false)
  const errorId = useId()
  const failed = state.kind === "failed"
  useEffect(() => {
    if (!failed) setOpen(false)
  }, [failed])

  let content = null
  if (loading) content = <span>Loading…</span>
  else if (state.kind === "pending" || state.kind === "saving") content = <span>Saving…</span>
  else if (state.kind === "saved") {
    content = idle ? null : (
      <span className="inline-flex items-center gap-1">
        <CheckIcon aria-hidden="true" weight="bold" className="size-3.5 text-ok" />
        Saved
      </span>
    )
  } else if (failed) {
    content = (
      <>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={errorId}
          onClick={() => setOpen((was) => !was)}
          className="inline-flex items-center gap-1 rounded-sm font-semibold text-danger underline-offset-2 hover:underline focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
        >
          <WarningCircleIcon aria-hidden="true" weight="bold" className="size-3.5" />
          Not saved
        </button>
        <Key size="sm" onClick={onRetry}>
          Retry
        </Key>
        {open ? (
          <p id={errorId} className="absolute top-full right-0 z-10 mt-1 w-72 rounded-sm border border-solid border-line bg-surface p-2 text-sm text-text shadow-key">
            {state.error?.message ?? "The changes could not be saved."}
          </p>
        ) : null}
      </>
    )
  } else {
    // Stale and logged out have their own banner and dialog. This only says the changes are still waiting.
    content = (
      <span className="inline-flex items-center gap-1 font-semibold text-danger">
        <WarningCircleIcon aria-hidden="true" weight="bold" className="size-3.5" />
        Not saved
      </span>
    )
  }

  return (
    <div data-testid="save-state" aria-live="polite" className="relative inline-flex items-center gap-2 text-muted">
      {content}
    </div>
  )
}
