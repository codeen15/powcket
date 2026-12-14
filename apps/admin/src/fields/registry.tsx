import { lazy, Suspense, useId, type ComponentType } from "react"
import type { Field } from "@powcket/schema"
import { labelOf } from "../schema/label.ts"
import { BooleanInput } from "./BooleanInput.tsx"
import { DateInput } from "./DateInput.tsx"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"
import { JsonInput } from "./JsonInput.tsx"
import { LoadBoundary, LoadFailedNotice } from "./LoadFailed.tsx"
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

// The block editor (with dnd-kit) is fetched when a blocks field is first shown, so the main bundle stays small.
// Importing it lazily also keeps it out of a loop: it renders its blocks' fields with this registry.
const BlocksEditor = lazy(() => import("../blocks/BlocksInput.tsx"))

/** A blocks field: the block editor, with its label shown while the editor loads, or if it couldn't. */
function BlocksInput(props: FieldProps<unknown>) {
  const labelId = useId()
  const label = (
    <span id={labelId} className="text-sm font-semibold text-text">
      {labelOf(props.name, props.field)}
    </span>
  )
  return (
    <LoadBoundary
      fallback={
        <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1">
          {label}
          <LoadFailedNotice />
        </div>
      }
    >
      <Suspense
        fallback={
          <div role="group" aria-labelledby={labelId} aria-busy="true" className="flex flex-col gap-1">
            {label}
            <p className="text-base text-muted">Loading the blocks</p>
          </div>
        }
      >
        <BlocksEditor {...props} />
      </Suspense>
    </LoadBoundary>
  )
}

/** The input for each field type. */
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
  blocks: BlocksInput,
}

function Unsupported({ name, field }: FieldProps<unknown>) {
  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={[]}>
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
