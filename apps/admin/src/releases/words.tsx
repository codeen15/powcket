import { Link } from "@tanstack/react-router"
import type { Issue } from "../api/client.ts"
import type { ReleaseProblem, ReleaseStatus } from "../api/releases.ts"
import { labelOf } from "../schema/label.ts"

const labels: Record<ReleaseStatus, string> = { open: "Open", scheduled: "Scheduled", publishing: "Publishing", published: "Published", failed: "Failed" }

// The dot differs in shape as well as colour: hollow, half-filled, solid, and a square for a failure.
const dots: Record<ReleaseStatus, string> = {
  open: "rounded-full border-line-strong bg-transparent",
  scheduled: "rounded-full border-accent-text bg-[linear-gradient(90deg,var(--accent-text)_50%,transparent_50%)]",
  publishing: "rounded-full border-accent-text bg-accent-text",
  published: "rounded-full border-ok bg-ok",
  failed: "border-danger bg-danger",
}

/** A release's state as a dot and a word. The word carries the meaning. */
export function ReleaseStatusLabel({ status }: { status: ReleaseStatus }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" data-status={status} className={`inline-block size-2 shrink-0 border border-solid ${dots[status]}`} />
      {labels[status]}
    </span>
  )
}

/** What to call an entry: its title, a singleton's type, or "Untitled". */
export const nameOf = ({ type, entryId, title }: { type: string | null; entryId: string | null; title: string | null }) =>
  entryId === null && type !== null ? labelOf(type) : (title ?? "Untitled")

/** Links to an entry. */
export function EntryLink({ type, entryId, title }: { type: string; entryId: string | null; title: string | null }) {
  const look = "rounded-sm font-medium hover:underline focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
  const name = nameOf({ type, entryId, title })
  if (entryId === null)
    return (
      <Link to="/s/$singleton" params={{ singleton: type }} className={look}>
        {name}
      </Link>
    )
  return (
    <Link to="/c/$collection/$id" params={{ collection: type, id: entryId }} className={look}>
      {name}
    </Link>
  )
}

/** What is wrong with a field, such as "Price needs a value" or "Body, block 2: Heading needs a value". */
export function issueWords({ path, message }: Issue): string {
  const [field = "", index, ...rest] = path.split(".")
  const said = message === "is required" ? "needs a value" : message
  if (index === undefined) return `${labelOf(field)} ${said}`
  return `${labelOf(field)}, block ${Number(index) + 1}${rest.length > 0 ? `: ${rest.map(labelOf).join(", ")}` : ""} ${said}`
}

export const entriesIn = (count: number) => (count === 1 ? "1 entry" : `${count} entries`)

/** Why a release failed, in a few words for a list. */
export function failedWords(problems: ReleaseProblem[]): string {
  const about = new Set(problems.filter(({ type }) => type !== null).map(({ type, entryId }) => `${type}/${entryId}`)).size
  if (about === 0) return problems[0]?.message ?? "It couldn't be published"
  const need = about === 1 ? "needs" : "need"
  return `${entriesIn(about)} ${need} ${problems.every(({ message }) => message === "is required") ? "a value" : "attention"}`
}
