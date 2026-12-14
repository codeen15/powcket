import { Switch } from "../components/ui/switch.tsx"
import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

export function BooleanInput({ name, field, value, onChange, issues }: FieldProps<boolean | null | undefined>) {
  const on = value === true
  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={issues}>
      {({ "aria-required": _required, ...control }) => (
        <div className="flex items-center gap-2">
          <Switch {...control} checked={on} onCheckedChange={onChange} />
          <span aria-hidden="true" className="text-sm text-muted">
            {on ? "On" : "Off"}
          </span>
        </div>
      )}
    </FieldShell>
  )
}
