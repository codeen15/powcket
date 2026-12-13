import type { BlockDef, EntityDef, Field, SchemaDef } from "@powcket/schema"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useBlocker, useNavigate } from "@tanstack/react-router"
import { useEffect, useMemo, useReducer, useRef, useState } from "react"
import { lockSchema, schemaStateQuery, unlockSchema, type SchemaState } from "../api/schema.ts"
import { Confirm } from "../components/Confirm.tsx"
import { Key } from "../components/Key.tsx"
import { contentTypesRoute, type BuilderSearch } from "../routes/content-types.tsx"
import { AddFieldMenu } from "./AddFieldMenu.tsx"
import { addField, addType, countChanges, deleteField, issuesOf, moveField, type Group, type TypeRef } from "./draft.ts"
import { FieldList } from "./FieldList.tsx"
import { FieldSettings } from "./FieldSettings.tsx"
import { LockBanner } from "./LockBanner.tsx"
import { GROUPS, TypeList } from "./TypeList.tsx"
import { TypeSettings } from "./TypeSettings.tsx"

type Type = EntityDef | BlockDef

/** The schema as saved (`base`, at `revision`) and the working copy being edited (`current`). */
export type Draft = { base: SchemaDef; revision: string | null; current: SchemaDef }
type DraftAction = { kind: "change"; schema: SchemaDef }

function reduceDraft(draft: Draft, action: DraftAction): Draft {
  switch (action.kind) {
    case "change":
      return { ...draft, current: action.schema }
  }
}

/** The content type builder: types on the left, the selected type's fields in the middle, a field's settings on the right. */
export function BuilderPage() {
  const state = useQuery(schemaStateQuery)
  if (state.isPending) {
    return (
      <p role="status" className="p-pad text-muted">
        Loading content types
      </p>
    )
  }
  // Only a first load that failed has nothing to show. A later refresh that fails keeps the builder and its changes.
  if (state.data === undefined) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-pad">
        <p className="text-danger">{state.error?.message ?? "The content types could not be loaded."}</p>
        <Key onClick={() => void state.refetch()}>Try again</Key>
      </div>
    )
  }
  return <Builder state={state.data} refreshError={state.isRefetchError ? state.error.message : null} />
}

function Builder({ state, refreshError }: { state: SchemaState; refreshError: string | null }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const search = contentTypesRoute.useSearch()
  // The working copy starts from the schema as first loaded. Later answers only bring a new lock state.
  const [draft, dispatch] = useReducer(reduceDraft, state, (first): Draft => ({ base: first.schema, revision: first.revision, current: first.schema }))
  const { base, current } = draft
  const editable = state.mode === "dev" || state.lock?.locked === false

  // Old addresses of renamed types, and old names of renamed fields (after their type's address), so the selection
  // follows a rename instead of going back to the first type, or to no field
  const renamed = useRef(new Map<string, string>()).current
  const renamedFields = useRef(new Map<string, string>()).current
  const selection = select(current, search, renamed, renamedFields)
  useEffect(() => {
    if (selection.key === search.type && selection.field === search.field) return
    const next: BuilderSearch = {}
    if (selection.key) next.type = selection.key
    if (selection.field) next.field = selection.field
    void navigate({ to: "/content-types", search: next, replace: true })
  }, [navigate, selection.key, selection.field, search.type, search.field])

  // Focus moves after the change it follows has rendered: to a new field's settings, or to the field that took a
  // deleted one's place
  const pendingFocus = useRef<{ to: "settings"; field: string } | { to: "row"; field: string } | { to: "add" } | null>(null)
  useEffect(() => {
    const focus = pendingFocus.current
    if (!focus) return
    if (focus.to === "settings") {
      // The new field is selected once the address has caught up
      if (selection.field !== focus.field) return
      document.querySelector<HTMLElement>("[data-field-heading]")?.focus()
    } else if (focus.to === "row") {
      document.querySelector<HTMLElement>(`[data-field-row="${CSS.escape(focus.field)}"] a`)?.focus()
    } else {
      document.querySelector<HTMLElement>("[data-add-field] button")?.focus()
    }
    pendingFocus.current = null
  })

  /** New types (by id) and fields (by type and field id) whose name was typed by hand, so it no longer follows the label. */
  const [namedByHand, setNamedByHand] = useState<ReadonlySet<string>>(new Set())
  const issues = useMemo(() => issuesOf(current), [current])

  // Leaving the builder with unsaved changes asks first. Moving between types and fields doesn't.
  const changed = useRef(false)
  changed.current = useMemo(() => countChanges(base, current), [base, current]) > 0
  const blocker = useBlocker({
    shouldBlockFn: ({ current: from, next }) => changed.current && from.pathname !== next.pathname,
    enableBeforeUnload: () => changed.current,
    withResolver: true,
  })

  const [askUnlock, setAskUnlock] = useState(false)
  const lockChange = useMutation({
    mutationFn: (locked: boolean) => (locked ? lockSchema() : unlockSchema()),
    onSuccess: (lock) => queryClient.setQueryData(schemaStateQuery.queryKey, (old) => (old ? { ...old, lock } : old)),
  })

  function add(group: Group, label: string) {
    const added = addType(current, group, label)
    dispatch({ kind: "change", schema: added.schema })
    void navigate({ to: "/content-types", search: { type: `${group}.${added.name}` } })
  }

  const ref = selection.ref
  const type = selection.type
  const savedType = ref && type ? savedVersion(base, ref, type) : undefined
  const handKey = ref && type ? (type.id ?? selection.key!) : ""
  const field: Field | undefined = selection.field && type ? type.fields[selection.field] : undefined
  // Field ids are only unique within a type, so the type's own key comes first
  const fieldHandKey = field ? `${handKey}.${field.id ?? selection.field}` : ""
  const savedField = field !== undefined && savedType !== undefined && hasField(savedType, selection.field!, field.id)
  const markNamedByHand = (key: string) => setNamedByHand((before) => (before.has(key) ? before : new Set(before).add(key)))

  function addNewField(fieldType: Field["type"], label: string) {
    if (!ref) return
    const added = addField(current, ref, fieldType, label)
    dispatch({ kind: "change", schema: added.schema })
    pendingFocus.current = { to: "settings", field: added.name }
    void navigate({ to: "/content-types", search: { type: selection.key, field: added.name } })
  }

  function deleteSelectedField() {
    if (!ref || !type || !selection.field) return
    const names = Object.keys(type.fields)
    const at = names.indexOf(selection.field)
    const neighbour = names[at + 1] ?? names[at - 1]
    dispatch({ kind: "change", schema: deleteField(current, ref, selection.field) })
    pendingFocus.current = neighbour === undefined ? { to: "add" } : { to: "row", field: neighbour }
    void navigate({ to: "/content-types", search: { type: selection.key }, replace: true })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Content types</h1>
      <LockBanner
        state={state}
        busy={lockChange.isPending}
        onUnlock={() => setAskUnlock(true)}
        onLock={() => lockChange.mutate(true)}
      />
      {refreshError ? (
        <p role="status" className="border-b border-solid border-line bg-surface-2 px-pad py-2">
          {`${refreshError} Your unsaved changes are kept.`}
        </p>
      ) : null}
      {lockChange.isError ? (
        <p role="alert" className="border-b border-solid border-line bg-surface-2 px-pad py-2 text-danger">
          {lockChange.error.message}
        </p>
      ) : null}
      {/* Read-only shows everything and lets the selection move, but nothing can be changed */}
      <fieldset disabled={!editable} className="flex min-h-0 min-w-0 flex-1">
        <TypeList
          schema={current}
          isUnsaved={(group, name) => savedVersion(base, { group, name }, current[group]![name]!) === undefined}
          onAdd={add}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {ref && type ? (
            <>
              <TypeSettings
                key={handKey}
                schema={current}
                typeRef={ref}
                type={type}
                saved={savedType !== undefined}
                following={savedType === undefined && !namedByHand.has(handKey)}
                issues={issues}
                onChange={(schema, renamedTo) => {
                  if (renamedTo) renamed.set(selection.key!, `${ref.group}.${renamedTo}`)
                  dispatch({ kind: "change", schema })
                }}
                onNameEdited={() => markNamedByHand(handKey)}
              />
              <FieldList
                schema={current}
                typeKey={selection.key!}
                fields={type.fields}
                isUnsaved={(name, each) => !savedType || !hasField(savedType, name, each.id)}
                movable={editable}
                onMove={(name, toIndex) => dispatch({ kind: "change", schema: moveField(current, ref, name, toIndex) })}
              />
              <div data-add-field>
                <AddFieldMenu inBlock={ref.group === "blocks"} onAdd={addNewField} />
              </div>
            </>
          ) : (
            <p className="text-muted">No content types yet. Add a collection to start.</p>
          )}
        </div>
        <aside aria-label="Field settings" className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto border-l border-solid border-line p-4">
          {ref && field && selection.field ? (
            <FieldSettings
              key={fieldHandKey}
              schema={current}
              typeRef={ref}
              name={selection.field}
              field={field}
              saved={savedField}
              following={!savedField && !namedByHand.has(fieldHandKey)}
              issues={issues}
              onChange={(schema, renamedTo) => {
                if (renamedTo) renamedFields.set(`${selection.key}.${selection.field}`, renamedTo)
                dispatch({ kind: "change", schema })
              }}
              onNameEdited={() => markNamedByHand(fieldHandKey)}
              onDelete={deleteSelectedField}
            />
          ) : (
            <p className="text-muted">Select a field to see its settings.</p>
          )}
        </aside>
      </fieldset>

      {askUnlock ? (
        <Confirm
          title="Unlock editing?"
          body="Edits made here apply to the live site at once. Developers need to run powcket pull before their next deploy."
          action="Unlock editing"
          onCancel={() => setAskUnlock(false)}
          onConfirm={() => {
            setAskUnlock(false)
            lockChange.mutate(false)
          }}
        />
      ) : null}
      {blocker.status === "blocked" ? (
        <Confirm
          title="Leave without saving?"
          body="Your unsaved changes will be lost."
          action="Leave"
          cancel="Stay"
          danger
          onCancel={() => blocker.reset()}
          onConfirm={() => blocker.proceed()}
        />
      ) : null}
    </div>
  )
}

type Selection = { key?: string; ref?: TypeRef; type?: Type; field?: string }

/**
 * What the address selects in the working copy. A renamed type or field is found by its old address. A missing or unknown
 * type means the first type with no field, and a field the type doesn't have means none.
 */
function select(
  schema: SchemaDef,
  search: BuilderSearch,
  renamed: ReadonlyMap<string, string>,
  renamedFields: ReadonlyMap<string, string>,
): Selection {
  let key = search.type
  const seen = new Set<string>()
  while (key !== undefined && !findType(schema, key) && renamed.has(key) && !seen.has(key)) {
    seen.add(key)
    key = renamed.get(key)
  }
  let found = key === undefined ? undefined : findType(schema, key)
  // The field was the unknown type's, so it goes too
  let fieldName = search.field
  if (!found) {
    key = firstType(schema)
    found = key === undefined ? undefined : findType(schema, key)
    fieldName = undefined
  }
  if (!found) return {}
  const seenFields = new Set<string>()
  while (fieldName !== undefined && !Object.hasOwn(found.type.fields, fieldName) && !seenFields.has(fieldName)) {
    seenFields.add(fieldName)
    fieldName = renamedFields.get(`${key}.${fieldName}`)
  }
  const field = fieldName !== undefined && Object.hasOwn(found.type.fields, fieldName) ? fieldName : undefined
  return { key, ref: found.ref, type: found.type, field }
}

function findType(schema: SchemaDef, key: string): { ref: TypeRef; type: Type } | undefined {
  const dot = key.indexOf(".")
  const group = GROUPS.find((entry) => entry.group === key.slice(0, dot))?.group
  if (dot < 0 || !group) return undefined
  const name = key.slice(dot + 1)
  const types: Readonly<Record<string, Type>> = schema[group] ?? {}
  return Object.hasOwn(types, name) ? { ref: { group, name }, type: types[name]! } : undefined
}

function firstType(schema: SchemaDef): string | undefined {
  for (const { group } of GROUPS) {
    const name = Object.keys(schema[group] ?? {})[0]
    if (name !== undefined) return `${group}.${name}`
  }
  return undefined
}

/** The saved version of a type in the working copy, found by id (so a renamed type is still saved), or undefined for a new one. */
function savedVersion(base: SchemaDef, { group, name }: TypeRef, type: Type): Type | undefined {
  const types: Readonly<Record<string, Type>> = base[group] ?? {}
  if (type.id !== undefined) return Object.values(types).find((each) => each.id === type.id)
  return Object.hasOwn(types, name) ? types[name] : undefined
}

function hasField(type: Type, name: string, id: string | undefined): boolean {
  if (id !== undefined) return Object.values(type.fields).some((field) => field.id === id)
  return Object.hasOwn(type.fields, name)
}
