import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass"
import { useEffect, useRef, useState, type ReactNode } from "react"

/** How long to wait after the last key before a list is asked again. */
export const SEARCH_DELAY = 250

const controlBox =
  "flex h-ctl items-center gap-2 rounded-sm border border-solid border-line-strong bg-surface-2 px-2 text-muted " +
  "focus-within:outline-solid focus-within:outline-(length:--focus-w) focus-within:outline-offset-(length:--focus-w) focus-within:outline-focus"

/** A select with its label inside its box. */
export function Choice({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <label className={controlBox}>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)} className="bg-transparent font-semibold text-text outline-none">
        {children}
      </select>
    </label>
  )
}

/** A search box that says what was typed after a pause, or undefined when it is empty. `value` is the search as it is now. */
export function SearchBox({ label, value, onSearch }: { label: string; value: string | undefined; onSearch(value: string | undefined): void }) {
  const [text, setText] = useState(value ?? "")
  // The last search this component asked for, so a change from elsewhere (Clear filters, Back) can be told apart from our own.
  const sent = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // The newest one, because the filters around it may have changed during the pause.
  const search = useRef(onSearch)
  useEffect(() => void (search.current = onSearch))

  useEffect(() => {
    if (value === sent.current) return
    sent.current = value
    clearTimeout(timer.current)
    setText(value ?? "")
  }, [value])
  useEffect(() => () => clearTimeout(timer.current), [])

  function type(next: string) {
    setText(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      sent.current = next.trim() === "" ? undefined : next
      search.current(sent.current)
    }, SEARCH_DELAY)
  }

  return (
    <label className={`${controlBox} max-w-75 flex-1`}>
      <MagnifyingGlassIcon aria-hidden="true" className="size-4 shrink-0" />
      <span className="sr-only">{label}</span>
      <input
        type="search"
        data-autofocus
        value={text}
        onChange={(event) => type(event.target.value)}
        placeholder={label}
        className="w-full min-w-0 bg-transparent text-text outline-none placeholder:text-muted"
      />
    </label>
  )
}
