import { Select } from "../components/ui/select.tsx"
import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

export function SelectInput({ name, field, value, onChange, issues }: FieldProps<string | null | undefined>) {
  const options = field.type === "select" ? field.options : []
  const chosen = value ?? ""
  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={issues}>
      {(control) => (
        <Select {...control} value={chosen} onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}>
          {field.required ? (
            // Nothing is not an answer to a required field, but a new entry has none yet.
            chosen === "" ? (
              <option value="" disabled>
                Choose an option
              </option>
            ) : null
          ) : (
            <option value="">None</option>
          )}
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
      )}
    </FieldShell>
  )
}
