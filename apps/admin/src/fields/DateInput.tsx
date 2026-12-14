import { useState } from "react"
import { Input } from "../components/ui/input.tsx"
import { labelOf } from "../schema/label.ts"
import { fromInputValue, toInputValue, zoneName } from "./dates.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

type Draft = { date: string; time: string }

const split = (iso: string | null): Draft => {
  const local = toInputValue(iso)
  return { date: local.slice(0, 10), time: local.slice(11) }
}

/** What the two inputs hold as a UTC ISO time. A date with no time means the start of that day. */
const join = ({ date, time }: Draft) => (date === "" ? null : fromInputValue(`${date}T${time || "00:00"}`))

/**
 * A date and a time in the browser's timezone, which is named beside them, for a value that is a UTC ISO time.
 * Each part is its own input, so a date alone is a complete answer. What is on screen is kept here, because a
 * browser reports "" for a half-typed part, and that must not be taken for a cleared date.
 */
export function DateInput({ name, field, value, onChange, issues }: FieldProps<string | null | undefined>) {
  const label = labelOf(name, field)
  const iso = value ?? null
  const [seen, setSeen] = useState(iso)
  const [draft, setDraft] = useState(() => split(iso))
  if (iso !== seen) {
    setSeen(iso)
    // A value from outside (a reload, another edit) replaces what is on screen. Our own echo does not.
    if (iso !== join(draft)) setDraft(split(iso))
  }

  const change = (next: Draft) => {
    setDraft(next)
    const sent = join(next)
    if (next.date === "" || sent !== null) onChange(sent)
  }

  return (
    <FieldShell label={label} required={field.required} issues={issues}>
      {(control) => (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            {...control}
            type="date"
            className="w-auto"
            value={draft.date}
            onChange={(event) => {
              const date = event.target.value
              // Empty with a part typed is a date still being typed. Empty with nothing typed is a cleared date.
              if (date === "" && event.target.validity.badInput) return setDraft({ ...draft, date })
              change(date === "" ? { date, time: "" } : { date, time: draft.time || "00:00" })
            }}
          />
          <Input
            id={`${control.id}-time`}
            aria-label={`${label} time`}
            aria-describedby={control["aria-describedby"]}
            aria-invalid={control["aria-invalid"]}
            type="time"
            className="w-auto"
            value={draft.time}
            onChange={(event) => {
              const time = event.target.value
              if (time === "" && event.target.validity.badInput) return setDraft({ ...draft, time })
              // An empty time is the start of the day, and is shown as such.
              change({ ...draft, time: time === "" && draft.date !== "" ? "00:00" : time })
            }}
          />
          <span className="text-sm text-muted">{zoneName()}</span>
        </div>
      )}
    </FieldShell>
  )
}
