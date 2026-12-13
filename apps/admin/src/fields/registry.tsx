import type { ComponentType } from "react"
import type { Field } from "@powcket/schema"
import { labelOf } from "../schema/label.ts"
import { BooleanInput } from "./BooleanInput.tsx"
import { DateInput } from "./DateInput.tsx"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"
import { JsonInput } from "./JsonInput.tsx"
import { MediaInput } from "./MediaInput.tsx"
import { NumberInput } from "./NumberInput.tsx"
import { RelationInput } from "./RelationInput.tsx"
import { RichTextInput } from "./RichTextInput.tsx"
import { SelectInput } from "./SelectInput.tsx"
import { SlugInput } from "./SlugInput.tsx"
import { TextInput } from "./TextInput.tsx"

export type { FieldContext, FieldProps } from "./FieldShell.tsx"

// Each input takes the value type of its own field, so the registry cannot be more precise than any.
type Input = ComponentType<FieldProps<any>>

/** The input for each field type. Blocks add theirs here as they are built. */
const inputs: Partial<Record<Field["type"], Input>> = {
  text: TextInput,
  slug: SlugInput,
  number: NumberInput,
  boolean: BooleanInput,
  date: DateInput,
  select: SelectInput,
  json: JsonInput,
  media: MediaInput,
  richtext: RichTextInput,
  relation: RelationInput,
}

function Unsupported({ name, field }: FieldProps<unknown>) {
  return (
    <FieldShell label={labelOf(name)} required={field.required} issues={[]}>
      {({ id, "aria-describedby": describedBy }) => (
        <output id={id} aria-describedby={describedBy} className="text-base text-muted">
          This field type can't be edited here yet.
        </output>
      )}
    </FieldShell>
  )
}

/** The input component for a field type. A type with no input yet gets one that says so. */
export function fieldInput(type: Field["type"]): Input {
  return inputs[type] ?? Unsupported
}
