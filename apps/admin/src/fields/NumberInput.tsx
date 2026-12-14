import { Input } from "../components/ui/input.tsx"
import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

export function NumberInput({ name, field, value, onChange, issues }: FieldProps<number | null | undefined>) {
  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={issues}>
      {(control) => (
        <Input
          {...control}
          type="number"
          inputMode="decimal"
          step="any"
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        />
      )}
    </FieldShell>
  )
}
