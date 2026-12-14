import { useId, useState, type FormEvent } from "react"
import { Key } from "../components/Key.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { toInputValue, zoneName } from "../fields/dates.ts"
import { localToIso } from "./time.ts"

/** Asks when a release should go out, in the browser's timezone. `onSubmit` gets an ISO time with its offset. */
export function ScheduleDialog({
  publishAt,
  busy,
  failure,
  onSubmit,
  onCancel,
}: {
  /** When it is scheduled now. */
  publishAt: string | null
  busy: boolean
  failure: Error | null
  onSubmit(at: string): void
  onCancel(): void
}) {
  const id = useId()
  const start = toInputValue(publishAt)
  const [date, setDate] = useState(start.slice(0, 10))
  const [time, setTime] = useState(start.slice(11) || "09:00")
  const [problem, setProblem] = useState<string | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (date === "" || time === "") return setProblem("Choose a date and a time.")
    const at = localToIso(`${date}T${time}`)
    if (at === null) return setProblem("This time doesn't exist on that day, because the clocks go forward. Choose another one.")
    if (Date.parse(at) <= Date.now()) return setProblem("Choose a time in the future.")
    setProblem(null)
    onSubmit(at)
  }
  return (
    <Dialog labelledBy={id} onClose={onCancel}>
      <h2 id={id} className="text-lg font-semibold">
        Schedule this release
      </h2>
      <p className="text-muted">Each entry goes live as its latest draft at that time. Entries can still be added and edited until then.</p>
      <Form onSubmit={submit}>
        <FormError>{problem ?? failure?.message}</FormError>
        <div className="flex gap-3">
          <Field label="Date">
            <Input type="date" value={date} className="w-auto" data-autofocus onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Field label="Time">
            <Input type="time" value={time} className="w-auto" onChange={(event) => setTime(event.target.value)} />
          </Field>
        </div>
        <p className="text-sm text-muted">{`In your timezone, ${zoneName()}.`}</p>
        <div className="flex justify-end gap-2">
          <Key onClick={onCancel}>Cancel</Key>
          <Key type="submit" variant="primary" disabled={busy}>
            Schedule
          </Key>
        </div>
      </Form>
    </Dialog>
  )
}
