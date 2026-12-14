import type { EntityDef } from "@powcket/schema"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { PreviewAnswer } from "../api/preview.ts"
import { authQuery } from "../api/queries.ts"
import { Key } from "../components/Key.tsx"
import { labelOf } from "../schema/label.ts"

/** Why there is no preview to show. */
export type Problem =
  | Exclude<PreviewAnswer, { url: string }>
  | { needs: "entry" | "tab" }
  | { failed: string }
  /** The browser refused the frame: this page is older than the website address, or the website led elsewhere. */
  | { refused: "outdated" | "elsewhere" }

/** The reason in words, with what can be done about it. `fields` are the entry's, for what they are called. */
export function PreviewProblem({ problem, fields, onRetry }: { problem: Problem; fields: EntityDef["fields"]; onRetry(): void }) {
  const isOwner = useQuery(authQuery).data?.user?.role === "owner"
  if ("failed" in problem)
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-danger">{problem.failed}</p>
        <Key onClick={onRetry}>Try again</Key>
      </div>
    )
  if ("refused" in problem)
    return problem.refused === "outdated" ? (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p>The website address changed. Reload this page to see the preview.</p>
        <Key onClick={() => window.location.reload()}>Reload this page</Key>
      </div>
    ) : (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p>
          The website went to another address, which can't be shown here. If that happens right away, the website address in Settings has to be the one your
          website ends up at.
        </p>
        <Key onClick={onRetry}>Show the preview again</Key>
      </div>
    )
  if (problem.needs === "website")
    return isOwner ? (
      <p role="status">
        powcket doesn't know where your website is.{" "}
        <Link
          to="/settings/preview"
          className="rounded-sm text-accent-text underline focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
        >
          Set the website address
        </Link>
      </p>
    ) : (
      <p role="status">An owner has to set the website address first.</p>
    )
  return <p role="status">{problem.needs === "values" ? `Fill in ${problem.fields.map((name) => labelOf(name, fields[name])).join(" and ")} to see the preview.` : WORDS[problem.needs]}</p>
}

const WORDS = {
  entry: "The preview appears once this entry is saved.",
  tab: "Your browser didn't allow a new tab. Allow pop-ups for this page, then choose Preview again.",
  page: "This content type has no preview page any more.",
}
