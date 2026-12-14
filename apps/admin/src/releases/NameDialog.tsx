import { useId, useState, type FormEvent } from "react"
import { ApiFailure } from "../api/client.ts"
import { Key } from "../components/Key.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"

const MAX_NAME = 80

/** Asks for the name of a release, for a new one or to rename one. */
export function NameDialog({
  title,
  action,
  name: initial = "",
  busy,
  failure,
  onSubmit,
  onCancel,
}: {
  title: string
  action: string
  name?: string
  busy: boolean
  failure: Error | null
  onSubmit(name: string): void
  onCancel(): void
}) {
  const id = useId()
  const [name, setName] = useState(initial)
  const issue = failure instanceof ApiFailure ? failure.issues.find(({ path }) => path === "name")?.message : undefined

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!busy) onSubmit(name.trim())
  }
  return (
    <Dialog labelledBy={id} onClose={onCancel}>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      <Form onSubmit={submit}>
        <FormError>{failure && issue === undefined ? failure.message : undefined}</FormError>
        <Field label="Name" hint="Visitors never see it." error={issue}>
          <Input value={name} maxLength={MAX_NAME} autoComplete="off" data-autofocus onChange={(event) => setName(event.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Key onClick={onCancel}>Cancel</Key>
          <Key type="submit" variant="primary" disabled={busy}>
            {action}
          </Key>
        </div>
      </Form>
    </Dialog>
  )
}
