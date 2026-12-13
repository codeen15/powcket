import type { Icon } from "@phosphor-icons/react"
import { BracketsCurlyIcon } from "@phosphor-icons/react/dist/csr/BracketsCurly"
import { CalendarBlankIcon } from "@phosphor-icons/react/dist/csr/CalendarBlank"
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
import { labelOf } from "../schema/label.ts"
import { Sep, Tag } from "./Tag.tsx"

const typeIcons: Record<Exclude<Field["type"], "relation">, Icon> = {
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

const typeNames: Record<Field["type"], string> = {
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

const row =
  "relative flex h-row items-center gap-2 px-2 hover:bg-surface-2 " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus " +
  // The selected row has a bar at its edge as well as a colour
  "aria-[current=page]:bg-accent-soft aria-[current=page]:before:absolute aria-[current=page]:before:inset-y-0 " +
  "aria-[current=page]:before:left-0 aria-[current=page]:before:w-1 aria-[current=page]:before:bg-accent"

/** The fields of the selected type, in order: label, name, a short summary of the type, and tags. Each opens its settings, and the open one is marked as current. */
export function FieldList({
  schema,
  typeKey,
  fields,
  isUnsaved,
}: {
  schema: SchemaDef
  /** The selected type, as the address names it. */
  typeKey: string
  fields: Readonly<Record<string, Field>>
  isUnsaved(name: string, field: Field): boolean
}) {
  const entries = Object.entries(fields)
  if (entries.length === 0) return <p className="text-muted">No fields yet.</p>
  return (
    <ul aria-label="Fields" className="flex flex-col divide-y divide-line-soft rounded-md ring-1 ring-inset ring-line">
      {entries.map(([name, field]) => {
        const label = field.label ?? labelOf(name)
        const TypeIcon = field.type === "relation" ? null : typeIcons[field.type]
        return (
          <li key={field.id ?? name} className="first:*:rounded-t-md last:*:rounded-b-md">
            <Link
              to="/content-types"
              search={{ type: typeKey, field: name }}
              className={row}
            >
              <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-sm bg-surface-3 text-accent-text">
                {TypeIcon ? (
                  <TypeIcon className="size-4" />
                ) : (
                  <EntityIcon kind="collection" name={schema.collections[(field as { to: string }).to]?.icon} className="size-4" />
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
                {isUnsaved(name, field) ? (
                  <>
                    <Sep />
                    <Tag tone="accent">Unsaved</Tag>
                  </>
                ) : null}
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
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
