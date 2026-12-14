import { useQuery } from "@tanstack/react-query"
import { useId, useState, type FormEvent, type ReactNode } from "react"
import { ApiFailure } from "../api/client.ts"
import { createRelease, releasesQuery, type ReleaseAction, type ReleaseSummary } from "../api/releases.ts"
import { Key } from "../components/Key.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { Select } from "../components/ui/select.tsx"
import { formatScheduled } from "./time.ts"

/** A release that exists, or the name of one to make. */
export type PickedRelease = { id: string; name: string } | { id?: undefined; name: string }

/** The id of what was picked, after making it if it is new. */
export const releaseIdOf = async (picked: PickedRelease): Promise<string> => picked.id ?? (await createRelease(picked.name)).id

const NEW = "new"
const optionOf = ({ name, status, publishAt }: ReleaseSummary) => {
  if (status === "scheduled" && publishAt !== null) return `${name} (${formatScheduled(publishAt)})`
  return status === "failed" ? `${name} (failed)` : name
}

/** Asks which release to add something to, and what that release should do with it. */
export function ReleasePicker({
  title = "Add to a release",
  live,
  busy,
  failure,
  note,
  onPick,
  onCancel,
}: {
  title?: string
  /** It is on the live site, so a release can also take it down. */
  live: boolean
  busy: boolean
  failure: Error | null
  /** What adding to this release would also do. */
  note?(picked: PickedRelease): ReactNode
  onPick(picked: PickedRelease, action: ReleaseAction): void
  onCancel(): void
}) {
  const id = useId()
  const releases = useQuery(releasesQuery)
  const open = (releases.data ?? []).filter(({ status }) => status === "open" || status === "scheduled" || status === "failed")
  const [chosen, setChosen] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [action, setAction] = useState<ReleaseAction>("publish")

  const existing = open.find((release) => release.id === (chosen ?? open[0]?.id))
  const isNew = chosen === NEW || existing === undefined
  const picked: PickedRelease = isNew ? { name: name.trim() } : { id: existing.id, name: existing.name }
  const nameIssue = isNew && failure instanceof ApiFailure ? failure.issues.find(({ path }) => path === "name")?.message : undefined

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!busy && !releases.isPending) onPick(picked, live ? action : "publish")
  }
  return (
    <Dialog labelledBy={id} onClose={onCancel}>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      <Form onSubmit={submit}>
        <FormError>{failure && nameIssue === undefined ? failure.message : undefined}</FormError>
        {open.length > 0 || releases.isPending ? (
          <Field label="Release">
            <Select data-autofocus value={isNew ? NEW : existing.id} disabled={releases.isPending} onChange={(event) => setChosen(event.target.value)}>
              {open.map((release) => (
                <option key={release.id} value={release.id}>
                  {optionOf(release)}
                </option>
              ))}
              <option value={NEW}>New release…</option>
            </Select>
          </Field>
        ) : null}
        {isNew && !releases.isPending ? (
          <Field label="Name" hint="What to call the new release. Visitors never see it." error={nameIssue}>
            <Input value={name} maxLength={80} autoComplete="off" data-autofocus onChange={(event) => setName(event.target.value)} />
          </Field>
        ) : null}
        {live ? (
          <Field label="Change">
            <Select value={action} onChange={(event) => setAction(event.target.value as ReleaseAction)}>
              <option value="publish">Publish the latest draft</option>
              <option value="unpublish">Unpublish it</option>
            </Select>
          </Field>
        ) : null}
        {note?.(picked)}
        <div className="flex justify-end gap-2">
          <Key onClick={onCancel}>Cancel</Key>
          <Key type="submit" variant="primary" disabled={busy || releases.isPending}>
            Add
          </Key>
        </div>
      </Form>
    </Dialog>
  )
}
