import { DndContext, type UniqueIdentifier } from "@dnd-kit/core"
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import type { Icon } from "@phosphor-icons/react"
import { BracketsCurlyIcon } from "@phosphor-icons/react/dist/csr/BracketsCurly"
import { CalendarBlankIcon } from "@phosphor-icons/react/dist/csr/CalendarBlank"
import { DotsSixVerticalIcon } from "@phosphor-icons/react/dist/csr/DotsSixVertical"
import { HashIcon } from "@phosphor-icons/react/dist/csr/Hash"
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image"
import { LinkSimpleIcon } from "@phosphor-icons/react/dist/csr/LinkSimple"
import { ListChecksIcon } from "@phosphor-icons/react/dist/csr/ListChecks"
import { SquaresFourIcon } from "@phosphor-icons/react/dist/csr/SquaresFour"
import { TextAlignLeftIcon } from "@phosphor-icons/react/dist/csr/TextAlignLeft"
import { TextTIcon } from "@phosphor-icons/react/dist/csr/TextT"
import { ToggleLeftIcon } from "@phosphor-icons/react/dist/csr/ToggleLeft"
import type { Field, SchemaDef } from "@powcket/schema"
import { Link } from "@tanstack/react-router"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { MoveHint, useSortableList, type MovePosition } from "../components/sortable.tsx"
import { labelOf } from "../schema/label.ts"
import { Sep, Tag } from "./Tag.tsx"

export const typeIcons: Record<Exclude<Field["type"], "relation">, Icon> = {
  text: TextTIcon,
  richtext: TextAlignLeftIcon,
  number: HashIcon,
  boolean: ToggleLeftIcon,
  date: CalendarBlankIcon,
  select: ListChecksIcon,
  media: ImageIcon,
  json: BracketsCurlyIcon,
  slug: LinkSimpleIcon,
  blocks: SquaresFourIcon,
}

/** Each field type in words, in the order the Add field menu offers them. */
export const typeNames: Record<Field["type"], string> = {
  text: "Text",
  richtext: "Rich text",
  number: "Number",
  boolean: "Boolean",
  date: "Date",
  select: "Select",
  media: "Media",
  json: "JSON",
  slug: "Slug",
  relation: "Relation",
  blocks: "Blocks",
}

const rowClasses =
  "relative flex flex-col hover:bg-surface-2 first:rounded-t-md last:rounded-b-md " +
  // The selected row has a bar at its edge as well as a colour
  "has-aria-[current=page]:bg-accent-soft has-aria-[current=page]:before:absolute has-aria-[current=page]:before:inset-y-0 " +
  "has-aria-[current=page]:before:left-0 has-aria-[current=page]:before:w-1 has-aria-[current=page]:before:bg-accent"

const focusRing = "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"

/**
 * The fields of the selected type, in order: label, name, a short summary of the type, and tags. Each opens its
 * settings, and the open one is marked as current. A handle on each moves it, by dragging or with the keyboard.
 */
export function FieldList({
  schema,
  typeKey,
  fields,
  isUnsaved,
  movable,
  onMove,
}: {
  schema: SchemaDef
  /** The selected type, as the address names it. */
  typeKey: string
  fields: Readonly<Record<string, Field>>
  isUnsaved(name: string, field: Field): boolean
  /** Whether the fields can be moved, which they can't while the builder is read-only. */
  movable: boolean
  /** Puts the field at `toIndex` (0 is first). */
  onMove(name: string, toIndex: number): void
}) {
  const entries = Object.entries(fields)
  const ids = entries.map(([name, field]) => field.id ?? name)
  const sortable = useSortableList({
    ids,
    noun: "field",
    nameOf: (id: UniqueIdentifier) => {
      const entry = entries[ids.indexOf(id as string)]
      return entry ? (entry[1].label ?? labelOf(entry[0])) : "The field"
    },
    onMove: (active, over) => {
      const entry = entries[ids.indexOf(active as string)]
      const to = ids.indexOf(over as string)
      if (entry && to !== -1) onMove(entry[0], to)
    },
  })

  if (entries.length === 0) return <p className="text-muted">No fields yet.</p>
  return (
    <DndContext {...sortable.context}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul aria-label="Fields" className="flex flex-col divide-y divide-line-soft rounded-md ring-1 ring-inset ring-line">
          {entries.map(([name, field], index) => (
            <FieldRow
              key={ids[index]}
              id={ids[index]!}
              schema={schema}
              typeKey={typeKey}
              name={name}
              field={field}
              fields={fields}
              unsaved={isUnsaved(name, field)}
              movable={movable}
              reduceMotion={sortable.reduceMotion}
              hint={sortable.hintFor(ids[index]!)}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

function FieldRow({
  id,
  schema,
  typeKey,
  name,
  field,
  fields,
  unsaved,
  movable,
  reduceMotion,
  hint,
}: {
  id: string
  schema: SchemaDef
  typeKey: string
  name: string
  field: Field
  fields: Readonly<Record<string, Field>>
  unsaved: boolean
  movable: boolean
  reduceMotion: boolean
  /** Where a keyboard move has taken the row so far. */
  hint: MovePosition | null
}) {
  const label = field.label ?? labelOf(name)
  const TypeIcon = field.type === "relation" ? null : typeIcons[field.type]
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !movable,
    ...(reduceMotion ? { transition: null } : {}),
  })
  const moving = isDragging || hint !== null
  return (
    <li
      ref={setNodeRef}
      data-field-row={name}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={[rowClasses, isDragging ? "z-10 bg-surface shadow-key" : "", moving ? "outline-solid outline-(length:--focus-w) outline-focus" : ""]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex h-row items-center gap-1 pl-1">
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Move ${label}`}
          className={`grid h-ctl-sm w-ctl-sm shrink-0 cursor-grab touch-none place-items-center rounded-sm text-muted hover:bg-surface-3 hover:text-text active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`}
        >
          <DotsSixVerticalIcon aria-hidden="true" weight="bold" className="size-4" />
        </button>
        <Link to="/content-types" search={{ type: typeKey, field: name }} className={`flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm pr-2 ${focusRing}`}>
          <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-sm bg-surface-3 text-accent-text">
            {TypeIcon ? (
              <TypeIcon className="size-4" />
            ) : (
              <EntityIcon kind="collection" name={field.type === "relation" ? schema.collections[field.to]?.icon : undefined} className="size-4" />
            )}
          </span>
          <span className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden font-semibold whitespace-nowrap">
            <span className="truncate">{label}</span>
            <Sep />
            <code className="truncate text-sm font-normal text-muted">{name}</code>
          </span>
          <Sep />
          <span className="w-36 shrink-0 truncate text-muted">{summaryOf(field, fields, schema)}</span>
          <span className="flex w-32 shrink-0 justify-end gap-1">
            {field.required ? (
              <>
                <Sep />
                <Tag>Required</Tag>
              </>
            ) : null}
            {unsaved ? (
              <>
                <Sep />
                <Tag tone="accent">Unsaved</Tag>
              </>
            ) : null}
          </span>
        </Link>
      </div>
      {hint ? <MoveHint label={label} hint={hint} className="pb-1.5 pl-9" /> : null}
    </li>
  )
}

/** A field's type in a few words: "Select, 4 options", "One Author", "Many Authors", "Slug from Title", "Blocks, 3 allowed". */
export function summaryOf(field: Field, fields: Readonly<Record<string, Field>>, schema: SchemaDef): string {
  switch (field.type) {
    case "select":
      return `Select, ${field.options.length} ${field.options.length === 1 ? "option" : "options"}`
    case "relation": {
      if (!field.to) return typeNames.relation
      const target = Object.hasOwn(schema.collections, field.to) ? schema.collections[field.to] : undefined
      const words = target?.label ?? labelOf(field.to)
      return field.many ? `Many ${words}` : `One ${singular(words)}`
    }
    case "slug": {
      const source = field.from !== undefined && Object.hasOwn(fields, field.from) ? fields[field.from] : undefined
      return source ? `Slug from ${source.label ?? labelOf(field.from!)}` : typeNames.slug
    }
    case "blocks":
      return `Blocks, ${field.allow.length} allowed`
    default:
      return typeNames[field.type]
  }
}

// Nouns ending in "ie", whose plural only adds "s"
const IE_NOUNS = new Set(["movie", "cookie", "zombie", "calorie", "rookie", "selfie", "hoodie", "smoothie", "tie", "pie", "lie"])

/** The last word made singular, for the common English plurals a collection is named with: "Authors" gives "Author". */
function singular(words: string): string {
  const last = /\S+$/.exec(words)?.[0] ?? ""
  const lower = last.toLowerCase()
  const start = words.slice(0, words.length - last.length)
  const drop = (count: number) => `${start}${last.slice(0, -count)}`
  if (/(ss|us|is)$/.test(lower) || ["news", "series", "species"].includes(lower)) return words
  // "Categories", but "Movies" and "Days"
  if (lower.endsWith("ies")) return /[^aeiou]ies$/.test(lower) && !IE_NOUNS.has(lower.slice(0, -1)) ? `${drop(3)}y` : drop(1)
  // "Addresses", "Statuses", "Boxes", "Matches", "Dishes", but "Courses" and "Houses"
  if (/(sses|[^aeiou]uses|xes|zzes|ches|shes)$/.test(lower)) return drop(2)
  if (lower.endsWith("s")) return drop(1)
  return words
}
