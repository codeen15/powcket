import { ListDashesIcon } from "@phosphor-icons/react/dist/csr/ListDashes"
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import type { SchemaDef } from "@powcket/schema"
import { Link } from "@tanstack/react-router"
import { useId, useState, type FormEvent } from "react"
import { EntityIcon, type EntityKind } from "../components/EntityIcon.tsx"
import { Key } from "../components/Key.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Field, Form } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { labelOf } from "../schema/label.ts"
import type { Group } from "./draft.ts"
import { nameFromLabel } from "./names.ts"
import { Sep, Tag } from "./Tag.tsx"

export const GROUPS: readonly { group: Group; kind: EntityKind; title: string; one: string }[] = [
  { group: "collections", kind: "collection", title: "Collections", one: "collection" },
  { group: "singletons", kind: "singleton", title: "Singletons", one: "singleton" },
  { group: "blocks", kind: "block", title: "Blocks", one: "block" },
]

/** The menu groups in the address, where a type's key would be. */
export const MENU = "menu"

const row =
  "flex h-nav items-center gap-2 rounded-sm px-2 hover:bg-surface-2 " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus " +
  // The selected type stands out by weight as well as colour
  "aria-[current=page]:bg-accent-soft aria-[current=page]:font-semibold"

/** The left column: the menu groups, then every type by group, each with its field count, and a New key per group. The selected type is current. */
export function TypeList({
  schema,
  isUnsaved,
  onAdd,
}: {
  schema: SchemaDef
  isUnsaved(group: Group, name: string): boolean
  onAdd(group: Group, label: string): void
}) {
  const [adding, setAdding] = useState<(typeof GROUPS)[number] | null>(null)
  const menuGroups = schema.menu?.length ?? 0

  return (
    <nav aria-label="Types" className="flex w-50 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-solid border-line px-2.5 py-3">
      <Link to="/content-types" search={{ type: MENU }} className={`${row} shrink-0`}>
        {({ isActive }) => (
          <>
            <ListDashesIcon aria-hidden="true" weight={isActive ? "fill" : "regular"} className={`size-4 shrink-0 ${isActive ? "text-accent-text" : ""}`} />
            <span className="truncate">Menu groups</span>
            <Sep />
            <span className="ml-auto text-sm font-normal text-muted">
              {menuGroups}
              <span className="sr-only">{menuGroups === 1 ? " group" : " groups"}</span>
            </span>
          </>
        )}
      </Link>
      {GROUPS.map((entry) => {
        const types = Object.entries(schema[entry.group] ?? {})
        return (
          <section key={entry.group} className="flex flex-col gap-0.5 pt-2.5">
            <div className="flex items-center justify-between gap-2 pb-1 pl-2">
              <h2 className="text-sm font-normal text-muted">{entry.title}</h2>
              <Key size="sm" variant="ghost" icon={<PlusIcon className="size-3.5" />} aria-label={`New ${entry.one}`} onClick={() => setAdding(entry)}>
                New
              </Key>
            </div>
            {types.map(([name, type]) => {
              const key = `${entry.group}.${name}`
              const count = Object.keys(type.fields).length
              return (
                <Link key={type.id ?? key} to="/content-types" search={{ type: key }} className={row}>
                  {({ isActive }) => (
                    <>
                      <EntityIcon kind={entry.kind} name={type.icon} filled={isActive} className={`size-4 shrink-0 ${isActive ? "text-accent-text" : ""}`} />
                      <span className="truncate">{type.label ?? labelOf(name)}</span>
                      {isUnsaved(entry.group, name) ? (
                        <>
                          <Sep />
                          <Tag tone="accent">Unsaved</Tag>
                        </>
                      ) : null}
                      <Sep />
                      <span className="ml-auto text-sm font-normal text-muted">
                        {count}
                        <span className="sr-only">{count === 1 ? " field" : " fields"}</span>
                      </span>
                    </>
                  )}
                </Link>
              )
            })}
          </section>
        )
      })}
      {adding ? (
        <NewTypeDialog
          one={adding.one}
          onCancel={() => setAdding(null)}
          onAdd={(label) => {
            setAdding(null)
            onAdd(adding.group, label)
          }}
        />
      ) : null}
    </nav>
  )
}

/** Asks for the new type's label. Its name in code is made from the label. */
function NewTypeDialog({ one, onCancel, onAdd }: { one: string; onCancel(): void; onAdd(label: string): void }) {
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
    <Dialog labelledBy={id} onClose={onCancel}>
      <h2 id={id} className="text-lg font-semibold">
        {`New ${one}`}
      </h2>
      <Form onSubmit={submit}>
        <Field label="Label" error={error}>
          <Input
            value={label}
            maxLength={60}
            autoComplete="off"
            data-autofocus
            onChange={(event) => {
              setLabel(event.target.value)
              setError(null)
            }}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Key onClick={onCancel}>Cancel</Key>
          <Key type="submit" variant="primary">
            Add
          </Key>
        </div>
      </Form>
    </Dialog>
  )
}
