import { useId, type ReactNode } from "react"
import type { Field } from "@powcket/schema"
import { Label } from "../components/ui/label.tsx"

/** What an input needs to know about the entry it is part of. */
export type FieldContext = {
  /** The values of the entry as edited so far, by field name. */
  entry: Record<string, unknown>
  /** The fields of the entry, for an input that names another one. */
  fields?: Readonly<Record<string, Field>>
  /** True when the entry has ever been published. */
  published: boolean
  /** Records that a slug field has started or stopped following its source. */
  setFollowing(name: string, following: boolean): void
  /** The slug fields that are following their source. */
  following: ReadonlySet<string>
}

export type FieldProps<V> = {
  name: string
  field: Field
  value: V
  onChange(value: V): void
  /** What is wrong with the value, in words for the person editing. */
  issues: string[]
  context: FieldContext
}

/** What the control inside a shell must carry for the label, hint and issues to reach assistive technology. */
export type ControlAttributes = { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean; "aria-required"?: boolean }

type ShellProps = {
  label: string
  required?: boolean
  issues: string[]
  hint?: ReactNode
  /** The second argument is the id of the label, for a control that a label's `for` cannot name, such as an editable element. */
  children(control: ControlAttributes, labelId: string): ReactNode
}

/** A label, one control, and the hint and issues for it, tied together. The label is the control's name. */
export function FieldShell({ label, required, issues, hint, children }: ShellProps) {
  const id = useId()
  const labelId = `${id}-label`
  const hintId = `${id}-hint`
  const issuesId = `${id}-issues`
  const invalid = issues.length > 0
  const describedBy = [hint ? hintId : null, invalid ? issuesId : null].filter(Boolean).join(" ")
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <Label id={labelId} htmlFor={id}>{label}</Label>
        {required ? <span className="text-xs text-muted">Required</span> : null}
      </div>
      {children(
        {
          id,
          "aria-describedby": describedBy || undefined,
          "aria-invalid": invalid || undefined,
          "aria-required": required || undefined,
        },
        labelId,
      )}
      {hint ? (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      {invalid ? (
        <div id={issuesId} className="flex flex-col text-sm text-danger">
          {issues.map((issue) => (
            <p key={issue}>{issue}</p>
          ))}
        </div>
      ) : null}
    </div>
  )
}
