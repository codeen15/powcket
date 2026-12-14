import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash"
import type { BlockDef, EntityDef, SchemaDef } from "@powcket/schema"
import type { Issue } from "@powcket/schema/validate"
import { useState } from "react"
import { Confirm } from "../components/Confirm.tsx"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { Key } from "../components/Key.tsx"
import { Field } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { Select } from "../components/ui/select.tsx"
import { labelOf } from "../schema/label.ts"
import { deleteType, renameType, setTypeSettings, type TypeRef } from "./draft.ts"
import { addGroup, groupOf, placeTypes } from "./menu.ts"
import { nameOfGroup, NewGroupDialog } from "./NewGroupDialog.tsx"
import { BAD_NAME, followingName, RENAME_NOTE, unusableName } from "./names.ts"
import { IconPicker } from "./IconPicker.tsx"
import { PreviewUrlInput } from "./PreviewUrlInput.tsx"
import { GROUPS } from "./TypeList.tsx"

const MAX_NAME = 30

/** The selected type's label, name in code, preview page, menu group and Delete, above its fields. */
export function TypeSettings({
  schema,
  typeRef,
  type,
  saved,
  following,
  issues,
  onChange,
  onNameEdited,
}: {
  schema: SchemaDef
  typeRef: TypeRef
  type: EntityDef | BlockDef
  /** Whether the type is in the saved schema, so renaming it renames something code may use. */
  saved: boolean
  /** Whether the name is still made from the label: a new type whose name hasn't been edited. */
  following: boolean
  issues: readonly Issue[]
  /** A new working copy. `renamedTo` is the type's new name, when it has one. */
  onChange(schema: SchemaDef, renamedTo?: string): void
  onNameEdited(): void
}) {
  const { group, name } = typeRef
  const kind = GROUPS.find((entry) => entry.group === group)!
  const path = `${group}.${name}`
  const label = type.label ?? labelOf(name)
  /** What is typed in Name in code while it differs from the name in use. */
  const [typed, setTyped] = useState<string | null>(null)
  const [refused, setRefused] = useState<{ by: string[]; schema: SchemaDef } | null>(null)
  const [confirming, setConfirming] = useState(false)

  const typedProblem = typed !== null && typed !== name ? problemWith(typed, takenNames(schema, typeRef), group) : null
  const nameError = typedProblem ?? issueAt(issues, path, "Name in code")
  const labelError = issueAt(issues, `${path}.label`, "Label")

  function changeLabel(value: string) {
    let next = setTypeSettings(schema, typeRef, { label: value })
    const derived = following ? followingName(value, takenNames(schema, typeRef)) : null
    if (derived && derived !== name) next = renameType(next, typeRef, derived)
    onChange(next, derived && derived !== name ? derived : undefined)
  }

  function changeName(value: string) {
    onNameEdited()
    setTyped(value)
    // A name with a problem stays out of the schema. One made of digits would also move the type to the front,
    // because JavaScript puts keys like "1" before every other.
    if (value === name || problemWith(value, takenNames(schema, typeRef), group)) return
    onChange(renameType(schema, typeRef, value), value)
  }

  function startDelete() {
    const result = deleteType(schema, typeRef)
    if ("refusedBy" in result) setRefused({ by: result.refusedBy, schema })
    else setConfirming(true)
  }

  function confirmDelete() {
    setConfirming(false)
    const result = deleteType(schema, typeRef)
    if ("schema" in result) onChange(result.schema)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2.5">
        <span aria-hidden="true" className="grid size-9.5 shrink-0 place-items-center rounded-md bg-surface-2 text-accent-text shadow-key ring-1 ring-inset ring-line">
          <EntityIcon kind={kind.kind} name={type.icon} filled className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate text-xl font-bold">{label}</h2>
          <code className="truncate text-sm text-muted">{name}</code>
        </div>
      </div>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <Field label="Label" error={labelError}>
            <Input value={type.label ?? ""} placeholder={labelOf(name)} maxLength={60} autoComplete="off" onChange={(event) => changeLabel(event.target.value)} />
          </Field>
        </div>
        <div className="min-w-0 flex-1">
          <Field label="Name in code" hint={saved ? RENAME_NOTE : undefined} error={nameError}>
            <Input
              className="font-mono"
              value={typed ?? name}
              maxLength={MAX_NAME}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => changeName(event.target.value)}
              // A name that couldn't be used gives way to the one in use
              onBlur={() => setTyped(null)}
            />
          </Field>
        </div>
        <IconPicker kind={kind.kind} value={type.icon} onChange={(icon) => onChange(setTypeSettings(schema, typeRef, { icon: icon ?? "" }))} />
      </div>
      {group === "blocks" ? null : (
        <PreviewUrlInput
          typeRef={typeRef}
          type={type as EntityDef}
          error={issueAt(issues, `${path}.previewUrl`, "Preview page")}
          onChange={(previewUrl) => onChange(setTypeSettings(schema, typeRef, { previewUrl }))}
        />
      )}
      {group === "blocks" ? null : <MenuGroupChoice schema={schema} name={name} onChange={onChange} />}
      <div className="flex flex-col items-start gap-1">
        <Key variant="danger" icon={<TrashIcon className="size-4" />} onClick={startDelete}>
          {`Delete ${kind.one}`}
        </Key>
        {refused && refused.schema === schema ? (
          <p role="alert" className="text-sm text-danger">
            {`Change or delete ${refused.by.join(", ")} first.`}
          </p>
        ) : null}
      </div>
      {confirming ? (
        <Confirm
          title={`Delete ${label}?`}
          body="It's removed when you save your changes."
          action="Delete"
          danger
          onCancel={() => setConfirming(false)}
          onConfirm={confirmDelete}
        />
      ) : null}
    </div>
  )
}

/** Which group of the left menu the type is in. A new place is at the end of the group. */
function MenuGroupChoice({ schema, name, onChange }: { schema: SchemaDef; name: string; onChange(schema: SchemaDef): void }) {
  const [adding, setAdding] = useState(false)
  return (
    <div className="flex items-end gap-2">
      <div className="w-60">
        <Field label="Menu group">
          <Select
            value={groupOf(schema, name) ?? ""}
            onChange={(event) => onChange(placeTypes(schema, [name], event.target.value === "" ? null : Number(event.target.value)))}
          >
            <option value="">None</option>
            {(schema.menu ?? []).map((group, at) => (
              <option key={at} value={at}>
                {nameOfGroup(group)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Key icon={<PlusIcon className="size-4" />} onClick={() => setAdding(true)}>
        New group
      </Key>
      {adding ? (
        <NewGroupDialog
          schema={schema}
          onCancel={() => setAdding(false)}
          onAdd={(label) => {
            setAdding(false)
            onChange(addGroup(schema, label, [name]))
          }}
        />
      ) : null}
    </div>
  )
}

/** The names another type in the same space already has: collections and singletons share theirs. */
function takenNames(schema: SchemaDef, { group, name }: TypeRef): Set<string> {
  const groups = group === "blocks" ? (["blocks"] as const) : (["collections", "singletons"] as const)
  const names = new Set(groups.flatMap((each) => Object.keys(schema[each] ?? {})))
  names.delete(name)
  return names
}

/** Why a typed name can't be used for the type, or null. The rest of the rules show as the schema's own issues. */
function problemWith(value: string, taken: Set<string>, group: TypeRef["group"]): string | null {
  if (unusableName(value)) return `Name in code ${BAD_NAME}`
  if (taken.has(value)) return group === "blocks" ? `Another block is already called ${value}` : `Another collection or singleton is already called ${value}`
  return null
}

/** The schema's issue at `path`, after the input's label: "Name in code is a reserved name". */
function issueAt(issues: readonly Issue[], path: string, label: string): string | undefined {
  const issue = issues.find((each) => each.path === path)
  return issue ? `${label} ${issue.message}` : undefined
}
