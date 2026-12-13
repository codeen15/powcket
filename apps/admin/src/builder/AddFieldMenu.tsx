import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import type { Field } from "@powcket/schema"
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { Key } from "../components/Key.tsx"
import { Field as FormField } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { typeIcons, typeNames } from "./FieldList.tsx"
import { nameFromLabel } from "./names.ts"

/** Every field type, in the order they are offered, with a line on what each is for. */
export const FIELD_TYPES: readonly { type: Field["type"]; description: string }[] = [
  { type: "text", description: "Short text, like a title" },
  { type: "richtext", description: "Formatted text with links and lists" },
  { type: "number", description: "A number" },
  { type: "boolean", description: "Yes or no" },
  { type: "date", description: "A date, with an optional time" },
  { type: "select", description: "One of a list of options" },
  { type: "media", description: "An image or file" },
  { type: "relation", description: "Links to entries in a collection" },
  { type: "json", description: "Structured data for developers" },
  { type: "slug", description: "Part of a web address, made from a title" },
  { type: "blocks", description: "A page built from blocks" },
]

/** The field types a type can have: every one, but blocks don't go in a block. */
export function fieldTypesFor(inBlock: boolean) {
  return inBlock ? FIELD_TYPES.filter((entry) => entry.type !== "blocks") : FIELD_TYPES
}

const focusRing = "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"

type State = { step: "closed" } | { step: "menu" } | { step: "naming"; type: Field["type"] }

/**
 * Add field: a menu of field types, each with a line on what it is for, then the new field's label, asked for in
 * place. The arrow keys, Home and End move through the menu, Enter picks, and Esc goes back to Add field.
 */
export function AddFieldMenu({ inBlock, onAdd }: { inBlock: boolean; onAdd(type: Field["type"], label: string): void }) {
  const [state, setState] = useState<State>({ step: "closed" })
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const uid = useId()
  const menuId = `${uid}-menu`
  const open = state.step === "menu"

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setState({ step: "closed" })
    }
    document.addEventListener("mousedown", close)
    return () => document.removeEventListener("mousedown", close)
  }, [open])

  function back() {
    setState({ step: "closed" })
    trigger.current?.focus()
  }

  function onMenuKeyDown(event: KeyboardEvent) {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const go = (n: number) => {
      event.preventDefault()
      items[(n + items.length) % items.length]?.focus()
    }
    if (event.key === "ArrowDown") go(at + 1)
    else if (event.key === "ArrowUp") go(at - 1)
    else if (event.key === "Home") go(0)
    else if (event.key === "End") go(items.length - 1)
    else if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      back()
    } else if (event.key === "Tab") setState({ step: "closed" })
  }

  return (
    <div ref={root} className="relative flex flex-col items-start gap-2">
      <Key
        ref={trigger}
        icon={<PlusIcon className="size-4" />}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setState(open || state.step === "naming" ? { step: "closed" } : { step: "menu" })}
      >
        Add field
      </Key>
      {open ? (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label="Field types"
          onKeyDown={onMenuKeyDown}
          className="absolute top-full left-0 z-20 mt-1 flex w-80 flex-col rounded-md border border-solid border-line bg-surface p-1 shadow-key"
        >
          {fieldTypesFor(inBlock).map(({ type, description }) => {
            const descriptionId = `${uid}-${type}`
            return (
              <button
                key={type}
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-describedby={descriptionId}
                onClick={() => setState({ step: "naming", type })}
                className={`flex items-center gap-2.5 rounded-sm px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:bg-surface-3 ${focusRing}`}
              >
                <span aria-hidden="true" className="grid size-6.5 shrink-0 place-items-center rounded-sm bg-surface-3 text-accent-text">
                  {type === "relation" ? <EntityIcon kind="collection" className="size-4" /> : <TypeIconOf type={type} />}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold">{typeNames[type]}</span>
                  <small id={descriptionId} aria-hidden="true" className="text-sm text-muted">
                    {description}
                  </small>
                </span>
              </button>
            )
          })}
        </div>
      ) : null}
      {state.step === "naming" ? (
        <NewFieldLabel
          type={state.type}
          onCancel={back}
          onAdd={(label) => {
            setState({ step: "closed" })
            onAdd(state.type, label)
          }}
        />
      ) : null}
    </div>
  )
}

/** Asks for the new field's label, where Add field was. Its name in code is made from the label. */
function NewFieldLabel({ type, onCancel, onAdd }: { type: Field["type"]; onCancel(): void; onAdd(label: string): void }) {
  const id = useId()
  const [label, setLabel] = useState("")
  const [error, setError] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!label.trim()) return setError("Enter a label.")
    // A label without letters would make an empty name, or one of digits that JavaScript puts before every other
    if (!nameFromLabel(label)) return setError("Use at least one letter, so the label can make a name in code.")
    onAdd(label)
  }

  return (
    <form
      role="group"
      aria-labelledby={id}
      noValidate
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.preventDefault()
        onCancel()
      }}
      className="flex w-80 max-w-full flex-col gap-2 rounded-md border border-solid border-line bg-surface p-3 shadow-key"
    >
      <h3 id={id} className="font-semibold">{`New ${inWords(typeNames[type])} field`}</h3>
      <FormField label="Label" error={error}>
        <Input
          value={label}
          maxLength={60}
          autoComplete="off"
          autoFocus
          onChange={(event) => {
            setLabel(event.target.value)
            setError(null)
          }}
        />
      </FormField>
      <div className="flex justify-end gap-2">
        <Key onClick={onCancel}>Cancel</Key>
        <Key type="submit" variant="primary">
          Add
        </Key>
      </div>
    </form>
  )
}

/** A type's name inside a sentence: "rich text", but "JSON". */
function inWords(name: string): string {
  return name === name.toUpperCase() ? name : name.toLowerCase()
}

function TypeIconOf({ type }: { type: Exclude<Field["type"], "relation"> }) {
  const TypeIcon = typeIcons[type]
  return <TypeIcon className="size-4" />
}
