import type { BlockDef } from "@powcket/schema"
import { useId, useRef, useState, type KeyboardEvent } from "react"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { CommandEmpty, CommandInput, CommandItem, CommandList } from "../components/ui/command.tsx"
import { labelOf } from "../schema/label.ts"

export type AddBlockMenuProps = {
  /** The block types the field allows, in the schema's order. */
  allow: readonly string[]
  /** The schema's blocks, by name. A type the schema does not have is not offered. */
  defs: Readonly<Record<string, BlockDef>>
  onPick(type: string): void
  /** Asks to close. `restore` is true when the person closed it with Esc, so focus should go back to what opened it. */
  onClose(restore: boolean): void
}

/**
 * The searchable list of block types to add, shown under what opened it. The search box keeps the focus and names
 * the active option. Enter or a click adds that block, Esc closes, and leaving the menu closes it too.
 */
export function AddBlockMenu({ allow, defs, onPick, onClose }: AddBlockMenuProps) {
  const uid = useId()
  const listId = `${uid}-list`
  const optionId = (n: number) => `${uid}-option-${n}`
  const root = useRef<HTMLDivElement>(null)
  const [text, setText] = useState("")
  const [active, setActive] = useState(0)

  const wanted = text.trim().toLowerCase()
  const options = allow
    .filter((type) => defs[type] !== undefined)
    .map((type) => ({ type, label: labelOf(type, defs[type]), def: defs[type]! }))
    .filter((option) => wanted === "" || option.label.toLowerCase().includes(wanted) || option.type.toLowerCase().includes(wanted))
  const current = Math.min(active, Math.max(options.length - 1, 0))

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActive(Math.min(current + 1, options.length - 1))
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActive(Math.max(current - 1, 0))
    } else if (event.key === "Enter") {
      event.preventDefault()
      const option = options[current]
      if (option) onPick(option.type)
    } else if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
    }
  }

  return (
    <div
      ref={root}
      // A click anywhere in the menu but the search box keeps the focus in the search box, so the menu stays open.
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
      }}
      onBlur={(event) => {
        if (!root.current?.contains(event.relatedTarget as Node | null)) onClose(false)
      }}
      className="absolute top-full left-0 z-10 mt-2 flex w-80 flex-col gap-1.5 rounded-md border border-solid border-line bg-surface p-1.5 shadow-key"
    >
      <CommandInput
        autoFocus
        aria-label="Find a block"
        placeholder="Find a block"
        aria-controls={listId}
        aria-activedescendant={options.length > 0 ? optionId(current) : undefined}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setActive(0)
        }}
        onKeyDown={onKeyDown}
      />
      <CommandList id={listId} aria-label="Blocks" className="max-h-80">
        {options.map((option, n) => (
          <CommandItem
            key={option.type}
            id={optionId(n)}
            active={n === current}
            aria-selected={n === current}
            // Keep focus in the search box, where the keys are.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(option.type)}
            className="py-1.5"
          >
            <span aria-hidden="true" className="grid size-6.5 shrink-0 place-items-center rounded-sm bg-surface-3 text-accent-text">
              <EntityIcon kind="block" name={option.def.icon} className="size-4 shrink-0" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span data-label>{option.label}</span>
              <small className="truncate text-sm font-normal text-muted">{Object.entries(option.def.fields).map(([name, field]) => labelOf(name, field)).join(", ")}</small>
            </span>
          </CommandItem>
        ))}
      </CommandList>
      {options.length === 0 ? <CommandEmpty>No blocks match</CommandEmpty> : null}
    </div>
  )
}
