import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

/** For now this only shows which file the field holds. Choosing one arrives with the media library. */
export function MediaInput({ name, field, value, issues }: FieldProps<string | null | undefined>) {
  return (
    <FieldShell label={labelOf(name)} required={field.required} issues={issues}>
      {({ "aria-required": _required, ...control }) => (
        <output {...control} className={value ? "font-mono text-base text-text" : "text-base text-muted"}>
          {value ? value : "No file yet. The media library arrives in a later update."}
        </output>
      )}
    </FieldShell>
  )
}
