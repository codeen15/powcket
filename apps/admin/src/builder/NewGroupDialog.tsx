import type { MenuGroup, SchemaDef } from "@powcket/schema"
import { useId, useState, type FormEvent } from "react"
import { Key } from "../components/Key.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Field, Form } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"

export const NO_NAME = "Enter a name."
export const SAME_NAME = "Another group has this name."

/** What a menu group is called, also while its name is being typed and there is none yet. */
export const nameOfGroup = (group: MenuGroup) => group.label.trim() || "Unnamed group"

/** Asks for a new menu group's name. */
export function NewGroupDialog({ schema, onCancel, onAdd }: { schema: SchemaDef; onCancel(): void; onAdd(label: string): void }) {
  const id = useId()
  const [label, setLabel] = useState("")
  const [error, setError] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = label.trim()
    if (!name) return setError(NO_NAME)
    if (schema.menu?.some((group) => group.label.trim() === name)) return setError(SAME_NAME)
    onAdd(name)
  }

  return (
    <Dialog labelledBy={id} onClose={onCancel}>
      <h2 id={id} className="text-lg font-semibold">
        New group
      </h2>
      <Form onSubmit={submit}>
        <Field label="Name" error={error}>
          <Input
            value={label}
            maxLength={60}
            autoComplete="off"
            data-autofocus
            onChange={(event) => {
              setLabel(event.target.value)
              setError(null)
            }}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Key onClick={onCancel}>Cancel</Key>
          <Key type="submit" variant="primary">
            Add
          </Key>
        </div>
      </Form>
    </Dialog>
  )
}
