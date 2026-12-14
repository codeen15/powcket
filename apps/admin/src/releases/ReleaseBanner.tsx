import { Link } from "@tanstack/react-router"
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack"
import type { ReleaseRef } from "../api/releases.ts"
import { Key } from "../components/Key.tsx"
import { formatScheduled } from "./time.ts"

/** What will happen to this entry, and when, in a sentence or two. */
function words({ action, release: { name, status, publishAt } }: ReleaseRef): string {
  if (status === "publishing") return `${name} is being published right now.`
  const at = status === "scheduled" && publishAt !== null ? formatScheduled(publishAt) : null
  if (action === "unpublish") return at === null ? `${name} will unpublish this entry when it's published.` : `${name} will unpublish this entry on ${at}.`
  if (at !== null) return `In ${name}, scheduled for ${at}. Your edits go live with it.`
  return `In ${name}${status === "failed" ? ", which couldn't be published yet" : ""}. Your edits go live when it's published.`
}

/** Says that an entry is in a release, so nobody edits it without knowing when that goes live. */
export function ReleaseBanner({ of, busy, onRemove }: { of: ReleaseRef; busy: boolean; onRemove(): void }) {
  return (
    <section aria-label="Release" className="flex items-center gap-3 border-b border-solid border-line bg-accent-soft px-pad py-2">
      <StackIcon aria-hidden="true" weight="bold" className="size-4 shrink-0 text-accent-text" />
      <p role="status" className="min-w-0 flex-1 wrap-anywhere">
        {words(of)}
      </p>
      <Link
        to="/releases/$id"
        params={{ id: of.release.id }}
        className="rounded-sm font-semibold underline focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus"
      >
        Open release
      </Link>
      <Key size="sm" disabled={busy || of.release.status === "publishing"} onClick={onRemove}>
        Remove from release
      </Key>
    </section>
  )
}
