import {
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DndContextProps,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core"
import { sortableKeyboardCoordinates, type useSortable } from "@dnd-kit/sortable"
import { ArrowsDownUpIcon } from "@phosphor-icons/react/dist/csr/ArrowsDownUp"
import { DotsSixVerticalIcon } from "@phosphor-icons/react/dist/csr/DotsSixVertical"
import { useRef, useState } from "react"
import { useReducedMotion } from "./useReducedMotion.ts"

/**
 * What a list reordered with dnd-kit shares, so the block editor and the builder's fields behave the same: the
 * sensors, what screen readers hear, and where a keyboard move has got to. Only lazy chunks import this, so dnd-kit
 * stays out of the main bundle.
 */

/** Where a keyboard move has taken an item so far, for the hint under it. */
export type MovePosition = { position: number; count: number }

type Moving = { id: UniqueIdentifier; position: number; keyboard: boolean }

export function useSortableList({
  ids,
  noun,
  nameOf,
  onMove,
}: {
  /** The items' ids, in the order shown. */
  ids: readonly string[]
  /** What an item is called in the instructions: "block", "field". */
  noun: string
  /** What an item is called when it is moved: "Rich text". */
  nameOf(id: UniqueIdentifier): string
  /** An item was dropped on another's place. */
  onMove(active: UniqueIdentifier, over: UniqueIdentifier): void
}): {
  /** Spread on the DndContext. */
  context: Omit<DndContextProps, "children">
  /** Where the item is being moved with the keyboard, or null when it isn't. */
  hintFor(id: string): MovePosition | null
  reduceMotion: boolean
} {
  const reduceMotion = useReducedMotion()
  const announcedOver = useRef<UniqueIdentifier | null>(null)
  const [moving, setMoving] = useState<Moving | null>(null)
  const positionOf = (id: UniqueIdentifier) => ids.indexOf(id as string) + 1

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
      // dnd-kit reports the item over its own place as soon as it is picked up; that is not a move.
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
  const instructions = `To move a ${noun}, focus its handle and press Space to pick it up. Use the up and down arrow keys to move it, press Space to drop it, or Esc to cancel.`

  return {
    context: {
      sensors,
      collisionDetection: closestCenter,
      accessibility: { announcements, screenReaderInstructions: { draggable: instructions } },
      onDragStart: ({ active, activatorEvent }: DragStartEvent) =>
        setMoving({ id: active.id, position: positionOf(active.id), keyboard: activatorEvent instanceof KeyboardEvent }),
      onDragOver: ({ active, over }: DragOverEvent) => {
        if (over) setMoving((before) => (before && before.id === active.id ? { ...before, position: positionOf(over.id) } : before))
      },
      onDragEnd: ({ active, over }: DragEndEvent) => {
        setMoving(null)
        if (over && over.id !== active.id) onMove(active.id, over.id)
      },
      onDragCancel: () => setMoving(null),
    },
    hintFor: (id) => (moving && moving.keyboard && moving.id === id ? { position: moving.position, count: ids.length } : null),
    reduceMotion,
  }
}

/** The handle that moves an item, by dragging or with the keyboard. */
export function MoveHandle({
  name,
  sortable,
}: {
  name: string
  sortable: Pick<ReturnType<typeof useSortable>, "attributes" | "listeners" | "setActivatorNodeRef">
}) {
  return (
    <button
      ref={sortable.setActivatorNodeRef}
      type="button"
      {...sortable.attributes}
      {...sortable.listeners}
      aria-label={`Move ${name}`}
      className={
        "grid h-ctl-sm w-ctl-sm shrink-0 cursor-grab touch-none place-items-center rounded-sm text-muted hover:bg-surface-3 hover:text-text active:cursor-grabbing " +
        "disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
      }
    >
      <DotsSixVerticalIcon aria-hidden="true" weight="bold" className="size-4" />
    </button>
  )
}

/** The line under an item being moved with the keyboard. Screen readers hear the same from dnd-kit's live region, so this is for the eyes only. */
export function MoveHint({ label, hint, className }: { label: string; hint: MovePosition; className?: string }) {
  return (
    <p data-testid="move-hint" aria-hidden="true" className={["flex items-center gap-1.5 text-sm text-accent-text", className].filter(Boolean).join(" ")}>
      <ArrowsDownUpIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {`Moving ${label}: position ${hint.position} of ${hint.count}.`}{" "}
      <span>
        <kbd className="rounded-sm bg-accent-soft px-1 font-semibold">↑</kbd> <kbd className="rounded-sm bg-accent-soft px-1 font-semibold">↓</kbd> to move,{" "}
        <kbd className="rounded-sm bg-accent-soft px-1 font-semibold">Space</kbd> to drop, <kbd className="rounded-sm bg-accent-soft px-1 font-semibold">Esc</kbd> to cancel
      </span>
    </p>
  )
}
