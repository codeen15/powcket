import type { BlockDef } from "@powcket/schema"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ArrowDownIcon } from "@phosphor-icons/react/dist/csr/ArrowDown"
import { ArrowsDownUpIcon } from "@phosphor-icons/react/dist/csr/ArrowsDownUp"
import { ArrowUpIcon } from "@phosphor-icons/react/dist/csr/ArrowUp"
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown"
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight"
import { CopyIcon } from "@phosphor-icons/react/dist/csr/Copy"
import { DotsSixVerticalIcon } from "@phosphor-icons/react/dist/csr/DotsSixVertical"
import { DotsThreeIcon } from "@phosphor-icons/react/dist/csr/DotsThree"
import { RowsPlusBottomIcon } from "@phosphor-icons/react/dist/csr/RowsPlusBottom"
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash"
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { Key } from "../components/Key.tsx"
import { fieldInput, type FieldContext } from "../fields/registry.tsx"
import { labelOf } from "../schema/label.ts"
import { summaryOf, type BlockItem } from "./blocks.ts"

/** Where a keyboard move has taken the block so far, for the hint under it. */
export type MoveHint = { position: number; count: number }

export type BlockCardProps = {
  item: BlockItem
  /** The block's definition, or undefined when the schema no longer has its type (or the field no longer allows it). */
  def: BlockDef | undefined
  index: number
  count: number
  folded: boolean
  /** Set while this block is being moved with the keyboard. */
  hint: MoveHint | null
  /** Turns off the transition dnd-kit gives cards making way, for people who ask for less motion. */
  reduceMotion: boolean
  context: FieldContext
  /** The Add block menu, when it was opened from this card's menu. It shows under the card. */
  addMenu?: ReactNode
  onToggle(): void
  onDuplicate(): void
  onMove(by: -1 | 1): void
  onAddBelow(): void
  onRemove(): void
  onFieldChange(name: string, value: unknown): void
}

const focusRing = "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus"

/** The name a block goes by: its type in words, or "Unknown block" for an item with no type to read. */
export const blockLabel = (item: BlockItem) => (typeof item.type === "string" && item.type !== "" ? labelOf(item.type) : "Unknown block")

/**
 * One block in a blocks field: a handle to move it, a toggle that folds its fields away, its icon and name, a summary
 * when folded, Duplicate, and a menu with Add block below, Move up, Move down and Remove. A block whose type is gone
 * shows its values as they are, with only Remove.
 */
export function BlockCard(props: BlockCardProps) {
  const { item, def, index, count, folded, hint, reduceMotion, addMenu } = props
  const stale = def === undefined
  const label = blockLabel(item)
  const uid = useId()
  const headingId = `${uid}-heading`
  const bodyId = `${uid}-body`
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: { draggable: stale, droppable: false },
    ...(reduceMotion ? { transition: null } : {}),
  })
  const moving = isDragging || hint !== null
  const summary = !stale && folded ? summaryOf(def, item) : null

  return (
    <li
      ref={setNodeRef}
      data-block-card
      data-block-id={item.id}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={["relative list-none", isDragging ? "z-10" : ""].filter(Boolean).join(" ")}
    >
      <div
        className={[
          "rounded-md border border-solid bg-surface shadow-key",
          moving ? "border-focus outline-solid outline-(length:--focus-w) outline-accent-soft" : "border-line",
        ].join(" ")}
      >
        <div className="flex min-h-ctl items-center gap-2 py-1 pr-1.5 pl-1">
          {stale ? (
            <span aria-hidden="true" className="w-ctl-sm shrink-0" />
          ) : (
            <button
              ref={setActivatorNodeRef}
              type="button"
              {...attributes}
              {...listeners}
              aria-label={`Move ${label}`}
              className={`grid h-ctl-sm w-ctl-sm shrink-0 cursor-grab touch-none place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text active:cursor-grabbing ${focusRing}`}
            >
              <DotsSixVerticalIcon aria-hidden="true" weight="bold" className="size-4" />
            </button>
          )}
          {stale ? null : (
            <Key
              variant="ghost"
              size="sm"
              icon={folded ? <CaretRightIcon className="size-4" /> : <CaretDownIcon className="size-4" />}
              aria-label={`${label} fields`}
              aria-expanded={!folded}
              aria-controls={bodyId}
              onClick={props.onToggle}
            />
          )}
          <span aria-hidden="true" className="grid size-5.5 shrink-0 place-items-center rounded-sm bg-surface-3 text-accent-text">
            <EntityIcon kind="block" name={def?.icon} className="size-3.5 shrink-0" />
          </span>
          <h2 id={headingId} data-block-heading tabIndex={-1} className={`shrink-0 rounded-sm text-base font-semibold ${focusRing}`}>
            {label}
          </h2>
          {summary !== null ? (
            <span data-testid="block-summary" className="min-w-0 flex-1 truncate text-muted">
              {summary}
            </span>
          ) : (
            <span className="flex-1" />
          )}
          {stale ? (
            <Key variant="danger" size="sm" icon={<TrashIcon className="size-4" />} aria-label={`Remove ${label}`} onClick={props.onRemove}>
              Remove
            </Key>
          ) : (
            <span className="flex shrink-0 gap-0.5">
              <Key variant="ghost" size="sm" icon={<CopyIcon className="size-4" />} aria-label={`Duplicate ${label}`} title="Duplicate" onClick={props.onDuplicate} />
              <CardMenu
                label={label}
                actions={[
                  { name: "Add block below", icon: <RowsPlusBottomIcon className="size-4" />, onSelect: props.onAddBelow },
                  { name: "Move up", icon: <ArrowUpIcon className="size-4" />, disabled: index === 0, onSelect: () => props.onMove(-1) },
                  { name: "Move down", icon: <ArrowDownIcon className="size-4" />, disabled: index === count - 1, onSelect: () => props.onMove(1) },
                  { name: "Remove", icon: <TrashIcon className="size-4" />, danger: true, onSelect: props.onRemove },
                ]}
              />
            </span>
          )}
        </div>
        {stale ? (
          <div className="flex flex-col gap-2 border-t border-solid border-line-soft px-3.5 pt-3 pb-3.5">
            <p className="text-base text-muted">This block type no longer exists</p>
            <pre data-testid="block-json" className="max-h-60 overflow-auto rounded-sm bg-surface-2 p-2 font-mono text-sm whitespace-pre-wrap text-text">
              {JSON.stringify(item, null, 2)}
            </pre>
          </div>
        ) : (
          <div id={bodyId} hidden={folded} className="flex flex-col gap-3 border-t border-solid border-line-soft pt-3 pr-3.5 pb-3.5 pl-10">
            {Object.entries(def.fields).map(([name, field]) => {
              const FieldInput = fieldInput(field.type)
              return (
                <div key={name} data-block-field={name}>
                  <FieldInput
                    name={name}
                    field={field}
                    value={item[name]}
                    onChange={(value: unknown) => props.onFieldChange(name, value)}
                    issues={[]}
                    context={props.context}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
      {hint ? (
        // Screen readers hear the same from dnd-kit's live region, so this is for the eyes only.
        <p data-testid="move-hint" aria-hidden="true" className="flex items-center gap-1.5 pt-1.5 pl-10 text-sm text-accent-text">
          <ArrowsDownUpIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {`Moving ${label}: position ${hint.position} of ${hint.count}.`}{" "}
          <span>
            <kbd className="rounded-sm bg-accent-soft px-1 font-semibold">↑</kbd> <kbd className="rounded-sm bg-accent-soft px-1 font-semibold">↓</kbd> to move,{" "}
            <kbd className="rounded-sm bg-accent-soft px-1 font-semibold">Space</kbd> to drop, <kbd className="rounded-sm bg-accent-soft px-1 font-semibold">Esc</kbd> to cancel
          </span>
        </p>
      ) : null}
      {addMenu ? <div className="relative">{addMenu}</div> : null}
    </li>
  )
}

type Action = { name: string; icon: ReactNode; disabled?: boolean; danger?: boolean; onSelect(): void }

/**
 * The More button and its menu. Focus moves into the menu when it opens, the arrow keys, Home and End move between
 * items (disabled ones too, so they can be read), Esc closes it and returns focus, and Tab or a click elsewhere closes it.
 */
function CardMenu({ label, actions }: { label: string; actions: Action[] }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", close)
    return () => document.removeEventListener("mousedown", close)
  }, [open])

  function onKeyDown(event: KeyboardEvent) {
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
      setOpen(false)
      trigger.current?.focus()
    } else if (event.key === "Tab") setOpen(false)
  }

  return (
    <div ref={root} className="relative">
      <Key
        ref={trigger}
        variant="ghost"
        size="sm"
        icon={<DotsThreeIcon weight="bold" className="size-4" />}
        aria-label={`More actions for ${label}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-block-more
        onClick={() => setOpen(!open)}
      />
      {open ? (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={`Actions for ${label}`}
          onKeyDown={onKeyDown}
          className="absolute top-full right-0 z-20 mt-1 flex w-48 flex-col rounded-md border border-solid border-line bg-surface p-1 shadow-key"
        >
          {actions.map((action) => (
            <button
              key={action.name}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-disabled={action.disabled || undefined}
              onClick={() => {
                if (action.disabled) return
                setOpen(false)
                action.onSelect()
              }}
              className={[
                "flex min-h-ctl items-center gap-2 rounded-sm px-2 text-left text-base",
                action.danger ? "text-danger" : "text-text",
                "hover:bg-surface-2 focus-visible:bg-surface-3 aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
                focusRing,
              ].join(" ")}
            >
              <span aria-hidden="true" className="inline-flex shrink-0">
                {action.icon}
              </span>
              {action.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
