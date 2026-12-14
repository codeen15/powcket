import type { SchemaDef } from "@powcket/schema"
import { Link } from "@tanstack/react-router"
import type { Issue } from "../api/client.ts"
import type { ReleaseProblem, ReleaseStatus } from "../api/releases.ts"
import { labelOf, typeLabel } from "../schema/label.ts"
import { useSchema } from "../schema/useSchema.ts"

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
export const nameOf = (schema: SchemaDef, { type, entryId, title }: { type: string | null; entryId: string | null; title: string | null }) =>
  entryId === null && type !== null ? typeLabel(schema, type) : (title ?? "Untitled")

/** Links to an entry. */
export function EntryLink({ type, entryId, title }: { type: string; entryId: string | null; title: string | null }) {
  const look = "rounded-sm font-medium hover:underline focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
  const name = nameOf(useSchema(), { type, entryId, title })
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

/** What is wrong with a field of a type, such as "Price needs a value" or "Body, block 2: Heading needs a value". */
export function issueWords({ path, message }: Issue, schema: SchemaDef, type: string | null): string {
  const [field = "", index, ...rest] = path.split(".")
  const said = message === "is required" ? "needs a value" : message
  const def = type === null ? undefined : (schema.collections[type] ?? schema.singletons?.[type])?.fields[field]
  const label = labelOf(field, def)
  if (index === undefined) return `${label} ${said}`
  // The path doesn't say which block it is, so a field of one is named by its label only when every block agrees on it
  const inBlock = (name: string) => {
    const blocks = def?.type === "blocks" ? def.allow.flatMap((block) => schema.blocks?.[block]?.fields[name] ?? []) : []
    const labels = new Set(blocks.map((each) => labelOf(name, each)))
    return labels.size === 1 ? [...labels][0]! : labelOf(name)
  }
  return `${label}, block ${Number(index) + 1}${rest.length > 0 ? `: ${rest.map(inBlock).join(", ")}` : ""} ${said}`
}

export const entriesIn = (count: number) => (count === 1 ? "1 entry" : `${count} entries`)

/** Why a release failed, in a few words for a list. */
export function failedWords(problems: ReleaseProblem[]): string {
  const about = new Set(problems.filter(({ type }) => type !== null).map(({ type, entryId }) => `${type}/${entryId}`)).size
  if (about === 0) return problems[0]?.message ?? "It couldn't be published"
  const need = about === 1 ? "needs" : "need"
  return `${entriesIn(about)} ${need} ${problems.every(({ message }) => message === "is required") ? "a value" : "attention"}`
}
