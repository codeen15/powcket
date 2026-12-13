import { Component, type ReactNode } from "react"
import { Key } from "../components/Key.tsx"

/** What a field says when its editor's code couldn't be fetched, with a Reload key. */
export function LoadFailedNotice() {
  return (
    <div className="flex items-center gap-3 rounded-sm border border-solid border-line-strong bg-surface-2 px-2 py-1.5">
      <p className="flex-1 text-base text-muted">This field couldn't load. Reload the page to edit it.</p>
      <Key size="sm" onClick={() => window.location.reload()}>
        Reload
      </Key>
    </div>
  )
}

/**
 * Catches a lazy editor that failed to load (its chunk is gone after an update, or the network dropped), so only
 * that field shows `fallback` and the rest of the form keeps working.
 */
export class LoadBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
