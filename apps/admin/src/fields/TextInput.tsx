import { useLayoutEffect, useRef } from "react"
import { Textarea } from "../components/ui/textarea.tsx"
import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

/** A text field is a text area that starts one line tall and grows as the text does. */
export function TextInput({ name, field, value, onChange, issues }: FieldProps<string | null | undefined>) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const text = value ?? ""
  useLayoutEffect(() => {
    const area = ref.current
    if (!area) return
    area.style.height = "auto"
    // scrollHeight leaves out the borders, which the box includes.
    area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`
  }, [text])
  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={issues}>
      {(control) => <Textarea ref={ref} {...control} value={text} onChange={(event) => onChange(event.target.value)} />}
    </FieldShell>
  )
}
