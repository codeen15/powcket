import type { EntityDef } from "@powcket/schema"
import { PREVIEW_FIELD_TYPES } from "@powcket/schema/validate"
import { useId, useRef } from "react"
import { Key } from "../components/Key.tsx"
import { Field } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import type { TypeRef } from "./draft.ts"

/** Where the website shows entries of a type, with a button for each field whose value can be part of the address. */
export function PreviewUrlInput({
  typeRef,
  type,
  error,
  onChange,
}: {
  typeRef: TypeRef
  type: EntityDef
  error: string | undefined
  onChange(previewUrl: string): void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const value = type.previewUrl ?? ""
  const isCollection = typeRef.group === "collections"
  const usable = Object.entries(type.fields).flatMap(([name, field]) => (PREVIEW_FIELD_TYPES.includes(field.type) ? [name] : []))
  const example = isCollection ? `/${typeRef.name}/{${usable.includes("slug") ? "slug" : "id"}}` : "/"

  function insert(name: string) {
    const box = input.current!
    const start = box.selectionStart ?? value.length
    const text = `{${name}}`
    box.focus()
    // As if it was typed, so that the cursor stays behind it.
    box.setRangeText(text, start, box.selectionEnd ?? start, "end")
    onChange(box.value)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Field label="Preview page" hint="The page on your website that shows it, so people can see a draft before they publish." error={error}>
        <Input
          ref={input}
          id={id}
          className="font-mono"
          value={value}
          placeholder={example}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      </Field>
      <div role="group" aria-label="Add a field to the preview page" className="flex flex-wrap gap-1">
        {[...(isCollection ? ["id"] : []), ...usable].map((name) => (
          <Key key={name} size="sm" className="font-mono" aria-label={`Add {${name}}`} onClick={() => insert(name)}>
            {`{${name}}`}
          </Key>
        ))}
      </div>
    </div>
  )
}
