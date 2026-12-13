import { Input } from "../components/ui/input.tsx"
import { labelOf } from "../schema/label.ts"
import { fromInputValue, toInputValue, zoneName } from "./dates.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

/** A date and time in the browser's timezone, which is named beside it. The value is a UTC ISO time. */
export function DateInput({ name, field, value, onChange, issues }: FieldProps<string | null | undefined>) {
  return (
    <FieldShell label={labelOf(name)} required={field.required} issues={issues}>
      {(control) => (
        <div className="flex items-center gap-2">
          <Input {...control} type="datetime-local" className="w-auto" value={toInputValue(value ?? null)} onChange={(event) => onChange(fromInputValue(event.target.value))} />
          <span className="text-sm text-muted">{zoneName()}</span>
        </div>
      )}
    </FieldShell>
  )
}
