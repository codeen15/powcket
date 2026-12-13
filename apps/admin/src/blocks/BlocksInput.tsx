import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core"
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react"
import { Key } from "../components/Key.tsx"
import type { FieldContext, FieldProps } from "../fields/FieldShell.tsx"
import { labelOf } from "../schema/label.ts"
import { useSchema } from "../schema/useSchema.ts"
import { AddBlockMenu } from "./AddBlockMenu.tsx"
import { BlockCard, blockLabel, type MoveHint } from "./BlockCard.tsx"
import { addBlock, duplicateBlock, itemsOf, moveBlock, removeBlock, type BlockItem } from "./blocks.ts"

/** How long a removed block can be brought back. */
export const UNDO_FOR = 8_000

const NO_FOLLOWING: ReadonlySet<string> = new Set()
const noFollow = () => {}

const FOCUSABLE = 'input:not([type="hidden"]), textarea, select, button, [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

const instructions =
  "To move a block, focus its handle and press Space to pick it up. Use the up and down arrow keys to move it, press Space to drop it, or Esc to cancel."

const reducedMotion = "(prefers-reduced-motion: reduce)"
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia?.(reducedMotion)
      query?.addEventListener("change", changed)
      return () => query?.removeEventListener("change", changed)
    },
    () => window.matchMedia?.(reducedMotion).matches ?? false,
  )
}

type Focus = { id: string; to: "field" | "heading" | "more" } | { to: "add" }
type Removed = { item: BlockItem; index: number }
/** Where the Add block menu was opened: under a block (its id), or at the end (null). */
type Adding = { from: string | null }
type Moving = { id: UniqueIdentifier; position: number; keyboard: boolean }

/**
 * A blocks field: a card per block, an Add block menu, keyboard and pointer reordering with dnd-kit, and Undo after
 * Remove. The value is a list of `{ id, type, ...fields }`. Every change sends a new list in which the blocks that did
 * not change are the same objects as before, so their inputs see their own values come back unchanged.
 */
export default function BlocksInput({ name, field, value, onChange, issues, context }: FieldProps<unknown>) {
  const defs = useSchema().blocks ?? {}
  const allow = field.type === "blocks" ? field.allow : []
  const items = itemsOf(value)
  const ids = items.map((item) => item.id)
  const label = labelOf(name)
  const uid = useId()
  const labelId = `${uid}-label`
  const issuesId = `${uid}-issues`
  const reduceMotion = useReducedMotion()

  // The list as last sent, so two changes before the next render build on each other.
  const latest = useRef(items)
  latest.current = items
  const root = useRef<HTMLDivElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<Focus | null>(null)
  const announcedOver = useRef<UniqueIdentifier | null>(null)

  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const [adding, setAdding] = useState<Adding | null>(null)
  const [removed, setRemoved] = useState<Removed | null>(null)
  const [said, setSaid] = useState("")
  const [moving, setMoving] = useState<Moving | null>(null)

  // A removal can be undone for 8 seconds. A newer removal replaces it and has its own 8 seconds.
  useEffect(() => {
    if (!removed) return
    const timer = setTimeout(() => {
      // Focus on Undo would be lost with it, so it goes to Add block.
      if (root.current?.querySelector("[data-undo]")?.contains(document.activeElement)) addButton.current?.focus()
      setRemoved(null)
    }, UNDO_FOR)
    return () => clearTimeout(timer)
  }, [removed])

  // Focus moves after the change it follows has rendered.
  useEffect(() => {
    const focus = pendingFocus.current
    if (!focus) return
    pendingFocus.current = null
    if (focus.to === "add") {
      addButton.current?.focus()
      return
    }
    const card = root.current?.querySelector(`[data-block-id="${CSS.escape(focus.id)}"]`)
    if (!card) return
    const heading = card.querySelector<HTMLElement>("[data-block-heading]")
    if (focus.to === "field") (card.querySelector("[data-block-field]")?.querySelector<HTMLElement>(FOCUSABLE) ?? heading)?.focus()
    else if (focus.to === "more") card.querySelector<HTMLElement>("[data-block-more]")?.focus()
    else heading?.focus()
  })

  function send(next: BlockItem[]) {
    latest.current = next
    onChange(next)
  }
  const indexOf = (id: UniqueIdentifier) => latest.current.findIndex((item) => item.id === id)
  const nameOf = (id: UniqueIdentifier) => {
    const item = items.find((one) => one.id === id)
    return item ? blockLabel(item) : "The block"
  }
  const positionOf = (id: UniqueIdentifier) => ids.indexOf(id as string) + 1

  function add(type: string, at: number) {
    const place = Math.max(0, Math.min(at, latest.current.length))
    const next = addBlock(latest.current, type, place)
    const made = next[place]!
    send(next)
    setAdding(null)
    pendingFocus.current = { id: made.id, to: "field" }
  }

  function closeAdding(restore: boolean) {
    const from = adding?.from
    setAdding(null)
    if (!restore) return
    pendingFocus.current = from ? { id: from, to: "more" } : { to: "add" }
  }

  function duplicate(id: string) {
    const at = indexOf(id)
    if (at === -1) return
    const next = duplicateBlock(latest.current, at)
    const copy = next[at + 1]!
    send(next)
    setSaid(`Duplicated ${blockLabel(copy)} to position ${at + 2} of ${next.length}`)
    pendingFocus.current = { id: copy.id, to: "heading" }
  }

  function move(id: string, by: -1 | 1) {
    const from = indexOf(id)
    const to = from + by
    if (from === -1 || to < 0 || to >= latest.current.length) return
    const next = moveBlock(latest.current, from, to)
    send(next)
    setSaid(`Moved ${blockLabel(next[to]!)} to position ${to + 1} of ${next.length}`)
    pendingFocus.current = { id, to: "more" }
  }

  function remove(id: string) {
    const at = indexOf(id)
    if (at === -1) return
    const item = latest.current[at]!
    const next = removeBlock(latest.current, at)
    send(next)
    setRemoved({ item, index: at })
    const neighbour = next[at] ?? next[at - 1]
    pendingFocus.current = neighbour ? { id: neighbour.id, to: "heading" } : { to: "add" }
  }

  function undo() {
    if (!removed) return
    setRemoved(null)
    const current = latest.current
    // The block came back some other way (a reload), so there is nothing to undo.
    if (current.some((item) => item.id === removed.item.id)) return
    const next = current.slice()
    next.splice(Math.min(removed.index, current.length), 0, removed.item)
    send(next)
    pendingFocus.current = { id: removed.item.id, to: "heading" }
  }

  function changeField(id: string, fieldName: string, fieldValue: unknown) {
    const at = indexOf(id)
    if (at === -1) return
    const next = latest.current.slice()
    next[at] = { ...latest.current[at]!, [fieldName]: fieldValue }
    send(next)
  }

  function toggle(id: string) {
    setFolded((before) => {
      const next = new Set(before)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  // Reordering. dnd-kit moves the cards on screen while a block is carried; the list changes only when it is dropped.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, scrollBehavior: reduceMotion ? "auto" : "smooth" }),
  )

  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      announcedOver.current = active.id
      return `Picked up ${nameOf(active.id)} at position ${positionOf(active.id)} of ${ids.length}`
    },
    onDragOver: ({ active, over }) => {
      // dnd-kit reports the block over its own place as soon as it is picked up; that is not a move.
      if (!over || over.id === announcedOver.current) return undefined
      announcedOver.current = over.id
      return `${nameOf(active.id)} is at position ${positionOf(over.id)} of ${ids.length}`
    },
    onDragEnd: ({ active, over }) => {
      if (!over || over.id === active.id) return `Dropped ${nameOf(active.id)}. It stays at position ${positionOf(active.id)} of ${ids.length}`
      return `Moved ${nameOf(active.id)} to position ${positionOf(over.id)} of ${ids.length}`
    },
    onDragCancel: ({ active }) => `Cancelled. ${nameOf(active.id)} stays at position ${positionOf(active.id)} of ${ids.length}`,
  }

  function onDragStart({ active, activatorEvent }: DragStartEvent) {
    setMoving({ id: active.id, position: positionOf(active.id), keyboard: activatorEvent instanceof KeyboardEvent })
  }
  function onDragOver({ active, over }: DragOverEvent) {
    if (over) setMoving((before) => (before && before.id === active.id ? { ...before, position: positionOf(over.id) } : before))
  }
  function onDragEnd({ active, over }: DragEndEvent) {
    setMoving(null)
    if (!over || over.id === active.id) return
    const from = indexOf(active.id)
    const to = indexOf(over.id)
    if (from !== -1 && to !== -1) send(moveBlock(latest.current, from, to))
  }

  // Fields inside a block see the block as their entry. Their slugs never follow another field on their own.
  const contextOf = (item: BlockItem): FieldContext => ({ entry: item, published: context.published, following: NO_FOLLOWING, setFollowing: noFollow })
  const menu = (from: string | null) =>
    adding && adding.from === from ? (
      <AddBlockMenu allow={allow} defs={defs} onPick={(type) => add(type, from === null ? latest.current.length : indexOf(from) + 1)} onClose={closeAdding} />
    ) : null

  return (
    <div
      ref={root}
      role="group"
      aria-labelledby={labelId}
      aria-describedby={issues.length > 0 ? issuesId : undefined}
      className="flex flex-col gap-2"
    >
      <div className="flex items-baseline gap-2">
        <span id={labelId} className="text-sm font-semibold text-text">
          {label}
        </span>
        <span className="text-sm text-muted">{items.length === 1 ? "1 block" : `${items.length} blocks`}</span>
        {field.required ? <span className="text-xs text-muted">Required</span> : null}
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{ announcements, screenReaderInstructions: { draggable: instructions } }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => setMoving(null)}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {items.length > 0 ? (
            <ol role="list" aria-labelledby={labelId} className="m-0 flex list-none flex-col gap-2 p-0">
              {items.map((item, index) => {
                const def = allow.includes(item.type) ? defs[item.type] : undefined
                const hint: MoveHint | null = moving && moving.keyboard && moving.id === item.id ? { position: moving.position, count: items.length } : null
                return (
                  <BlockCard
                    key={item.id}
                    item={item}
                    def={def}
                    index={index}
                    count={items.length}
                    folded={folded.has(item.id)}
                    hint={hint}
                    reduceMotion={reduceMotion}
                    context={contextOf(item)}
                    addMenu={menu(item.id)}
                    onToggle={() => toggle(item.id)}
                    onDuplicate={() => duplicate(item.id)}
                    onMove={(by) => move(item.id, by)}
                    onAddBelow={() => setAdding({ from: item.id })}
                    onRemove={() => remove(item.id)}
                    onFieldChange={(fieldName, fieldValue) => changeField(item.id, fieldName, fieldValue)}
                  />
                )
              })}
            </ol>
          ) : (
            <p className="rounded-md border border-dashed border-line-strong px-3 py-2.5 text-base text-muted">No blocks yet</p>
          )}
        </SortableContext>
      </DndContext>
      {issues.length > 0 ? (
        <div id={issuesId} className="flex flex-col text-sm text-danger">
          {issues.map((issue) => (
            <p key={issue}>{issue}</p>
          ))}
        </div>
      ) : null}
      <p role="status" className="sr-only">
        {said}
      </p>
      <div data-testid="undo-toast" role="status" aria-live="polite" className="fixed bottom-pad left-1/2 z-30 -translate-x-1/2">
        {removed ? (
          <div data-undo className="flex items-center gap-3 rounded-md border border-solid border-line bg-surface py-2 pr-2 pl-3 shadow-key">
            <span>{`Removed ${blockLabel(removed.item)}`}</span>
            <Key size="sm" onClick={undo}>
              Undo
            </Key>
          </div>
        ) : null}
      </div>
      <div className="relative self-start">
        <Key
          ref={addButton}
          icon={<PlusIcon className="size-4" />}
          aria-expanded={adding?.from === null}
          onClick={() => setAdding(adding?.from === null ? null : { from: null })}
        >
          Add block
        </Key>
        {menu(null)}
      </div>
    </div>
  )
}
