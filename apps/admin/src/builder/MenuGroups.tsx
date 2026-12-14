import { DndContext } from "@dnd-kit/core"
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"
import type { MenuGroup, SchemaDef } from "@powcket/schema"
import type { Issue } from "@powcket/schema/validate"
import { useEffect, useId, useRef, useState } from "react"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { Key } from "../components/Key.tsx"
import { MoveHandle, MoveHint, useSortableList, type MovePosition } from "../components/sortable.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Input } from "../components/ui/input.tsx"
import { labelOf } from "../schema/label.ts"
import { menuSections, type MenuType } from "../schema/menu.ts"
import { IconPicker } from "./IconPicker.tsx"
import { addGroup, deleteGroup, groupOf, moveGroup, moveType, placeTypes, setGroup } from "./menu.ts"
import { nameOfGroup, NewGroupDialog, NO_NAME, SAME_NAME } from "./NewGroupDialog.tsx"
import { Sep } from "./Tag.tsx"

const NO_GROUPS: readonly MenuGroup[] = []
const nameOfType = ({ name, def }: MenuType) => def.label ?? labelOf(name)
const movingLook = "outline-solid outline-(length:--focus-w) outline-focus"

/**
 * The groups of the left menu: their names, icons, order and types. Like the rest of the builder it only changes the
 * working copy. Nothing here touches a type itself, so nothing asks first.
 */
export function MenuGroups({
  schema,
  issues,
  movable,
  onChange,
}: {
  schema: SchemaDef
  issues: readonly Issue[]
  /** Whether groups and types can be moved, which they can't while the builder is read-only. */
  movable: boolean
  onChange(schema: SchemaDef): void
}) {
  const title = useId()
  const groups = schema.menu ?? NO_GROUPS
  const [adding, setAdding] = useState(false)
  const { groups: sections, collections, singletons } = menuSections(schema)
  const ungrouped = [...collections, ...singletons]

  // Groups have no id, and their names change as they are typed. So each gets a key here, which its input and its
  // place keep through this panel's changes. A menu that changed in another way, such as by Discard, gets new ones.
  const nextKey = useRef(0)
  const newKey = () => `group-${nextKey.current++}`
  const [keyed, setKeyed] = useState(() => ({ groups, keys: groups.map(newKey) }))
  let { keys } = keyed
  if (keyed.groups !== groups) {
    keys = groups.map(newKey)
    setKeyed({ groups, keys })
  }
  function change(next: SchemaDef, nextKeys = keys) {
    setKeyed({ groups: next.menu ?? NO_GROUPS, keys: nextKeys })
    onChange(next)
  }

  // Focus moves after the change it follows has rendered, because what had it may be gone
  const root = useRef<HTMLElement>(null)
  const pendingFocus = useRef<string | null>(null)
  useEffect(() => {
    if (pendingFocus.current === null) return
    root.current?.querySelector<HTMLElement>(pendingFocus.current)?.focus()
    pendingFocus.current = null
  })
  const inGroup = (key: string | undefined, part: string) => `[data-menu-group="${key}"] ${part}`

  const sortable = useSortableList({
    ids: keys,
    noun: "group",
    nameOf: (id) => {
      const group = groups[keys.indexOf(id as string)]
      return group ? nameOfGroup(group) : "The group"
    },
    onMove: (active, over) => {
      const [from, to] = [keys.indexOf(active as string), keys.indexOf(over as string)]
      if (from !== -1 && to !== -1) change(moveGroup(schema, from, to), keys.toSpliced(from, 1).toSpliced(to, 0, keys[from]!))
    },
  })

  function remove(at: number) {
    const neighbour = keys[at + 1] ?? keys[at - 1]
    pendingFocus.current = neighbour === undefined ? "[data-new-group]" : inGroup(neighbour, "[data-delete-group]")
    change(deleteGroup(schema, at), keys.toSpliced(at, 1))
  }

  function takeOut(at: number, name: string) {
    const { items } = groups[at]!
    const index = items.indexOf(name)
    const neighbour = items[index + 1] ?? items[index - 1]
    pendingFocus.current = inGroup(keys[at], neighbour === undefined ? "[data-add-types]" : `[data-menu-type="${neighbour}"] [data-take-out]`)
    change(placeTypes(schema, [name], null))
  }

  return (
    <section ref={root} aria-labelledby={title} className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={title} className="text-xl font-bold">
            Menu groups
          </h2>
          <p className="text-muted">Groups come first in the left menu, in this order. Types in no group are listed below them.</p>
        </div>
        <Key data-new-group icon={<PlusIcon className="size-4" />} onClick={() => setAdding(true)}>
          New group
        </Key>
      </div>

      {groups.length === 0 ? (
        <p className="text-muted">No groups yet. Add one to keep collections and singletons that belong together in one place.</p>
      ) : (
        <>
          <DndContext {...sortable.context}>
            <SortableContext items={keys} strategy={verticalListSortingStrategy}>
              <ul aria-label="Groups" className="flex flex-col gap-3">
                {groups.map((group, at) => (
                  <GroupCard
                    key={keys[at]}
                    id={keys[at]!}
                    schema={schema}
                    group={group}
                    types={sections[at]!.types}
                    error={issues.some((issue) => issue.path === `menu.${at}.label`) ? (group.label.trim() ? SAME_NAME : NO_NAME) : null}
                    movable={movable}
                    reduceMotion={sortable.reduceMotion}
                    hint={sortable.hintFor(keys[at]!)}
                    onSettings={(settings) => change(setGroup(schema, at, settings))}
                    onDelete={() => remove(at)}
                    onAddTypes={(names) => change(placeTypes(schema, names, at))}
                    onMoveType={(name, to) => change(moveType(schema, at, name, to))}
                    onTakeOut={(name) => takeOut(at, name)}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          <p className="text-muted">
            {ungrouped.length === 0 ? "Every collection and singleton is in a group." : `Not in a group: ${ungrouped.map(nameOfType).join(", ")}`}
          </p>
        </>
      )}

      {adding ? (
        <NewGroupDialog
          schema={schema}
          onCancel={() => setAdding(false)}
          onAdd={(label) => {
            setAdding(false)
            const key = newKey()
            pendingFocus.current = inGroup(key, "[data-add-types]")
            change(addGroup(schema, label), [...keys, key])
          }}
        />
      ) : null}
    </section>
  )
}

function GroupCard({
  id,
  schema,
  group,
  types,
  error,
  movable,
  reduceMotion,
  hint,
  onSettings,
  onDelete,
  onAddTypes,
  onMoveType,
  onTakeOut,
}: {
  id: string
  schema: SchemaDef
  group: MenuGroup
  types: readonly MenuType[]
  /** What is wrong with the name. */
  error: string | null
  movable: boolean
  reduceMotion: boolean
  /** Where a keyboard move has taken the group so far. */
  hint: MovePosition | null
  onSettings(settings: { label?: string; icon?: string | undefined }): void
  onDelete(): void
  onAddTypes(names: string[]): void
  onMoveType(name: string, to: number): void
  onTakeOut(name: string): void
}) {
  const errorId = useId()
  const [adding, setAdding] = useState(false)
  const name = nameOfGroup(group)
  const sortable = useSortable({ id, disabled: !movable, ...(reduceMotion ? { transition: null } : {}) })
  const { setNodeRef, transform, transition, isDragging } = sortable

  const ids = types.map((type) => type.name)
  const typeList = useSortableList({
    ids,
    noun: "type",
    nameOf: (typeId) => {
      const type = types[ids.indexOf(typeId as string)]
      return type ? nameOfType(type) : "The type"
    },
    onMove: (active, over) => onMoveType(active as string, ids.indexOf(over as string)),
  })

  return (
    <li
      ref={setNodeRef}
      aria-label={name}
      data-menu-group={id}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={[
        "relative flex flex-col rounded-md bg-surface ring-1 ring-inset ring-line",
        isDragging ? "z-10 shadow-key" : "",
        isDragging || hint ? movingLook : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-center gap-2 p-2 pl-1">
        <MoveHandle name={`group ${name}`} sortable={sortable} />
        <IconPicker kind="group" value={group.icon} of={name} onChange={(icon) => onSettings({ icon })} />
        <Input
          aria-label="Group name"
          className="max-w-80 font-semibold"
          value={group.label}
          maxLength={60}
          autoComplete="off"
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => onSettings({ label: event.target.value })}
        />
        <Key
          data-delete-group
          variant="ghost"
          className="ml-auto"
          aria-label={`Delete ${name}`}
          title="Delete the group. Its types stay."
          icon={<TrashIcon className="size-4" />}
          onClick={onDelete}
        />
      </div>
      {error ? (
        <p id={errorId} className="pb-2 pl-19 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {hint ? <MoveHint label={name} hint={hint} className="pb-2 pl-9" /> : null}

      <div className="flex flex-col items-start gap-2 border-t border-solid border-line-soft py-2 pr-2 pl-9">
        {types.length === 0 ? (
          <p className="text-muted">No types yet. The group shows in the menu once it has one.</p>
        ) : (
          <DndContext {...typeList.context}>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <ul aria-label={`Types in ${name}`} className="flex w-full flex-col">
                {types.map((type) => (
                  <TypeRow
                    key={type.name}
                    type={type}
                    groupName={name}
                    movable={movable}
                    reduceMotion={reduceMotion}
                    hint={typeList.hintFor(type.name)}
                    onTakeOut={() => onTakeOut(type.name)}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        )}
        <Key size="sm" data-add-types aria-label={`Add types to ${name}`} icon={<PlusIcon className="size-3.5" />} onClick={() => setAdding(true)}>
          Add types
        </Key>
      </div>

      {adding ? (
        <AddTypesDialog
          schema={schema}
          group={group}
          onCancel={() => setAdding(false)}
          onAdd={(names) => {
            setAdding(false)
            onAddTypes(names)
          }}
        />
      ) : null}
    </li>
  )
}

function TypeRow({
  type,
  groupName,
  movable,
  reduceMotion,
  hint,
  onTakeOut,
}: {
  type: MenuType
  groupName: string
  movable: boolean
  reduceMotion: boolean
  hint: MovePosition | null
  onTakeOut(): void
}) {
  const label = nameOfType(type)
  const sortable = useSortable({ id: type.name, disabled: !movable, ...(reduceMotion ? { transition: null } : {}) })
  const { setNodeRef, transform, transition, isDragging } = sortable
  return (
    <li
      ref={setNodeRef}
      data-menu-type={type.name}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={[
        "relative flex flex-col rounded-sm hover:bg-surface-2",
        isDragging ? "z-10 bg-surface shadow-key" : "",
        isDragging || hint ? movingLook : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex h-ctl items-center gap-2">
        <MoveHandle name={label} sortable={sortable} />
        <EntityIcon kind={type.kind} name={type.def.icon} />
        <span className="min-w-0 truncate">{label}</span>
        <Key
          data-take-out
          size="sm"
          variant="ghost"
          className="ml-auto"
          aria-label={`Take ${label} out of ${groupName}`}
          title="Take out of the group"
          icon={<XIcon className="size-3.5" />}
          onClick={onTakeOut}
        />
      </div>
      {hint ? <MoveHint label={label} hint={hint} className="pb-1.5 pl-8" /> : null}
    </li>
  )
}

/** Chooses collections and singletons for a group. One that is in another group says so, and moves here. */
function AddTypesDialog({ schema, group, onCancel, onAdd }: { schema: SchemaDef; group: MenuGroup; onCancel(): void; onAdd(names: string[]): void }) {
  const title = useId()
  const [chosen, setChosen] = useState<readonly string[]>([])
  const { collections, singletons } = menuSections({ ...schema, menu: [] })
  const types = [...collections, ...singletons].filter(({ name }) => !group.items.includes(name))
  return (
    <Dialog labelledBy={title} onClose={onCancel}>
      <h2 id={title} className="text-lg font-semibold">
        {`Add types to ${nameOfGroup(group)}`}
      </h2>
      {types.length === 0 ? (
        <p>Every collection and singleton is already in this group.</p>
      ) : (
        <ul className="flex max-h-[60vh] flex-col overflow-y-auto">
          {types.map((type) => {
            const at = groupOf(schema, type.name)
            return (
              <li key={type.name}>
                <label className="flex min-h-ctl cursor-pointer items-center gap-2 rounded-sm px-2 hover:bg-surface-2">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-accent focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus"
                    checked={chosen.includes(type.name)}
                    onChange={(event) => setChosen(event.target.checked ? [...chosen, type.name] : chosen.filter((name) => name !== type.name))}
                  />
                  <EntityIcon kind={type.kind} name={type.def.icon} />
                  <span className="min-w-0 truncate">{nameOfType(type)}</span>
                  {at === null ? null : (
                    <>
                      <Sep />
                      <span className="ml-auto truncate pl-2 text-sm text-muted">{`in ${nameOfGroup(schema.menu![at]!)}`}</span>
                    </>
                  )}
                </label>
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex justify-end gap-2">
        <Key onClick={onCancel}>Cancel</Key>
        <Key
          variant="primary"
          disabled={chosen.length === 0}
          // In the order of the list, whatever order they were ticked in
          onClick={() => onAdd(types.flatMap(({ name }) => (chosen.includes(name) ? [name] : [])))}
        >
          Add
        </Key>
      </div>
    </Dialog>
  )
}
