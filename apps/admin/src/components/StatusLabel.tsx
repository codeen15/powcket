import type { Status } from "../schema/status.ts"

const labels: Record<Status, string> = { draft: "Draft", published: "Published", changed: "Changed" }

// The dot differs in shape as well as colour: hollow for a draft, solid for published, and half-filled for changed.
const dots: Record<Status, string> = {
  draft: "border-line-strong bg-transparent",
  published: "border-ok bg-ok",
  changed: "border-warn bg-[linear-gradient(90deg,var(--warn)_50%,transparent_50%)]",
}

/** An entry's state as a dot and a word. The word carries the meaning. */
export function StatusLabel({ status }: { status: Status }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" data-status={status} className={`inline-block size-2 shrink-0 rounded-full border border-solid ${dots[status]}`} />
      {labels[status]}
    </span>
  )
}
