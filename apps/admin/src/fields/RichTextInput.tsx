import { lazy, Suspense } from "react"
import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"
import { LoadBoundary, LoadFailedNotice } from "./LoadFailed.tsx"
import type { RichTextValue } from "./RichTextEditor.tsx"

export type { RichTextValue }

// The editor (Tiptap and ProseMirror) is most of the admin's weight, so it is fetched when a rich text field is first shown.
const RichTextEditor = lazy(() => import("./RichTextEditor.tsx"))

/** A rich text field is an editor for headings, lists, quotes, bold, italic and links. Its value is the editor's document. */
export function RichTextInput({ name, field, value, onChange, issues }: FieldProps<RichTextValue>) {
  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={issues}>
      {(control, labelId) => (
        <LoadBoundary
          fallback={
            <div id={control.id} role="group" aria-labelledby={labelId}>
              <LoadFailedNotice />
            </div>
          }
        >
          <Suspense
            fallback={
              <output id={control.id} aria-labelledby={labelId} aria-busy="true" className="block min-h-24 rounded-sm border border-solid border-line-strong bg-surface px-2 py-1 text-base text-muted">
                Loading the editor
              </output>
            }
          >
            <RichTextEditor value={value} onChange={onChange} control={control} labelId={labelId} />
          </Suspense>
        </LoadBoundary>
      )}
    </FieldShell>
  )
}
