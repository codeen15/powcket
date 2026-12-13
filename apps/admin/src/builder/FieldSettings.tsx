import { ArrowDownIcon } from "@phosphor-icons/react/dist/csr/ArrowDown"
import { ArrowUpIcon } from "@phosphor-icons/react/dist/csr/ArrowUp"
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"
import type { Field, SchemaDef } from "@powcket/schema"
import type { Issue } from "@powcket/schema/validate"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Key } from "../components/Key.tsx"
import { Field as FormField } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { Select } from "../components/ui/select.tsx"
import { Switch } from "../components/ui/switch.tsx"
import { labelOf } from "../schema/label.ts"
import { fieldTypesFor } from "./AddFieldMenu.tsx"
import { changeFieldType, renameField, updateField, type TypeRef } from "./draft.ts"
import { typeNames } from "./FieldList.tsx"
import { BAD_NAME, followingName, RENAME_NOTE, unusableName } from "./names.ts"

const MAX_NAME = 30
const focusRing = "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus"
const checkbox = `size-4 accent-accent ${focusRing}`

/**
 * The right column: the selected field's label, name in code and type, the settings its type has, Required, and
 * Delete field. What the schema check finds wrong with the field shows by the input it is about.
 */
export function FieldSettings({
  schema,
  typeRef,
  name,
  field,
  saved,
  following,
  issues,
  onChange,
  onNameEdited,
  onDelete,
}: {
  schema: SchemaDef
  typeRef: TypeRef
  name: string
  field: Field
  /** Whether the field is in the saved schema, so renaming it renames something code may use. */
  saved: boolean
  /** Whether the name is still made from the label: a new field whose name hasn't been edited. */
  following: boolean
  issues: readonly Issue[]
  /** A new working copy. `renamedTo` is the field's new name, when it has one. */
  onChange(schema: SchemaDef, renamedTo?: string): void
  onNameEdited(): void
  onDelete(): void
}) {
  const fields: Readonly<Record<string, Field>> = schema[typeRef.group]![typeRef.name]!.fields
  const label = field.label ?? labelOf(name)
  const others = new Set(Object.keys(fields).filter((other) => other !== name))
  /** What is typed in Name in code while it differs from the name in use. */
  const [typed, setTyped] = useState<string | null>(null)
  const uid = useId()

  const found = issuesOfField(issues, `${typeRef.group}.${typeRef.name}.fields.${name}`)
  const typedProblem = typed !== null && typed !== name ? problemWith(typed, others) : null

  function change(next: Field) {
    onChange(updateField(schema, typeRef, name, next))
  }
  /** The field with some settings changed. One set to undefined is taken away. */
  function set(settings: Record<string, unknown>) {
    const next: Record<string, unknown> = { ...field, ...settings }
    for (const key of Object.keys(settings)) if (settings[key] === undefined) delete next[key]
    change(next as Field)
  }

  function changeLabel(value: string) {
    const { label: _label, ...rest } = field
    let next = updateField(schema, typeRef, name, (value === "" ? rest : { ...rest, label: value }) as Field)
    const derived = following ? followingName(value, others) : null
    if (derived && derived !== name) next = renameField(next, typeRef, name, derived)
    onChange(next, derived && derived !== name ? derived : undefined)
  }

  function changeName(value: string) {
    onNameEdited()
    setTyped(value)
    if (value === name || problemWith(value, others)) return
    onChange(renameField(schema, typeRef, name, value), value)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-col">
        <h2 data-field-heading tabIndex={-1} className={`truncate rounded-sm text-lg font-semibold ${focusRing}`}>
          {label}
        </h2>
        <code className="truncate text-sm text-muted">{name}</code>
      </div>
      <FormField label="Label" error={found.take(".label", "Label")}>
        <Input value={field.label ?? ""} placeholder={labelOf(name)} maxLength={60} autoComplete="off" onChange={(event) => changeLabel(event.target.value)} />
      </FormField>
      <FormField label="Name in code" hint={saved ? RENAME_NOTE : undefined} error={typedProblem ?? found.take("", "Name in code")}>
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
      </FormField>
      <FormField label="Type" error={found.take(".type", "Type")}>
        <Select value={field.type} onChange={(event) => onChange(changeFieldType(schema, typeRef, name, event.target.value as Field["type"]))}>
          {fieldTypesFor(typeRef.group === "blocks").map(({ type }) => (
            <option key={type} value={type}>
              {typeNames[type]}
            </option>
          ))}
        </Select>
      </FormField>

      {field.type === "slug" ? (
        <FormField label="From" error={found.take(".from", "From")}>
          <Select value={field.from ?? ""} onChange={(event) => set({ from: event.target.value || undefined })}>
            <option value="">None</option>
            {Object.entries(fields)
              .filter(([other, each]) => each.type === "text" || other === field.from)
              .map(([other, each]) => (
                <option key={other} value={other}>
                  {each.label ?? labelOf(other)}
                </option>
              ))}
            {field.from !== undefined && !Object.hasOwn(fields, field.from) ? <option value={field.from}>{labelOf(field.from)}</option> : null}
          </Select>
        </FormField>
      ) : null}

      {field.type === "select" ? (
        <OptionList
          options={field.options}
          error={found.take(".options", "Options")}
          // An option's only shape rule is that it isn't empty
          optionErrors={field.options.map((_, index) => (found.take(`.options.${index}`, `Option ${index + 1}`) ? "This option is empty." : undefined))}
          onChange={(options) => set({ options })}
        />
      ) : null}

      {field.type === "relation" ? (
        <>
          <FormField label="To" error={found.take(".to", "To") && toProblem(schema, field.to)}>
            <Select value={field.to} onChange={(event) => set({ to: event.target.value })}>
              {Object.hasOwn(schema.collections, field.to) ? null : (
                <option value={field.to} disabled>
                  {field.to ? labelOf(field.to) : "Choose a collection"}
                </option>
              )}
              {Object.entries(schema.collections).map(([collection, def]) => (
                <option key={collection} value={collection}>
                  {def.label ?? labelOf(collection)}
                </option>
              ))}
            </Select>
          </FormField>
          <Choices legend="One or many" error={found.take(".many", "One or many")}>
            {(["one", "many"] as const).map((choice) => (
              <label key={choice} className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`${uid}-many`}
                  value={choice}
                  checked={(field.many === true) === (choice === "many")}
                  onChange={() => set({ many: choice === "many" ? true : undefined })}
                  className={checkbox}
                />
                {choice === "one" ? "One" : "Many"}
              </label>
            ))}
          </Choices>
        </>
      ) : null}

      {field.type === "blocks" ? (
        <Choices legend="Allowed blocks" error={found.take(".allow", "Allowed blocks")}>
          {allowChoices(schema, field.allow).map(({ block, words }) => (
            <label key={block} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={field.allow.includes(block)}
                onChange={(event) => set({ allow: event.target.checked ? [...field.allow, block] : field.allow.filter((each) => each !== block) })}
                className={checkbox}
              />
              {words}
            </label>
          ))}
          {Object.keys(schema.blocks ?? {}).length === 0 ? <p className="text-sm text-muted">No blocks yet. Add a block to allow it here.</p> : null}
        </Choices>
      ) : null}

      {field.type === "text" || field.type === "number" ? (
        <Toggle
          label="Unique"
          description="No two entries can have the same value"
          checked={field.unique === true}
          error={found.take(".unique", "Unique")}
          onChange={(on) => set({ unique: on || undefined })}
        />
      ) : null}
      <Toggle
        label="Required"
        description="Needed before publishing"
        checked={field.required === true}
        error={found.take(".required", "Required")}
        onChange={(on) => set({ required: on || undefined })}
      />

      {found.rest().length > 0 ? (
        <div className="flex flex-col text-sm text-danger">
          {found.rest().map((issue) => (
            <p key={issue}>{issue}</p>
          ))}
        </div>
      ) : null}
      <div>
        <Key variant="danger" icon={<TrashIcon className="size-4" />} onClick={onDelete}>
          Delete field
        </Key>
      </div>
    </div>
  )
}

/** A select's options: each can be renamed, moved up or down, or removed, and more can be added. */
function OptionList({
  options,
  error,
  optionErrors,
  onChange,
}: {
  options: readonly string[]
  error: string | undefined
  optionErrors: readonly (string | undefined)[]
  onChange(options: string[]): void
}) {
  const uid = useId()
  const root = useRef<HTMLFieldSetElement>(null)
  const pendingFocus = useRef<{ index: number; to: "input" | "up" | "down" } | "add" | null>(null)
  const [said, setSaid] = useState("")

  // Focus moves after the change it follows has rendered
  useEffect(() => {
    const focus = pendingFocus.current
    if (!focus) return
    pendingFocus.current = null
    if (focus === "add") return root.current?.querySelector<HTMLElement>("[data-add-option]")?.focus()
    const item = root.current?.querySelector(`[data-option="${focus.index}"]`)
    const target = item?.querySelector<HTMLElement>(focus.to === "input" ? "input" : `[data-move="${focus.to}"]`)
    target?.focus()
    if (focus.to === "input" && target instanceof HTMLInputElement) target.select()
  })

  const nameOf = (index: number) => options[index] || `option ${index + 1}`

  function add() {
    let number = options.length + 1
    while (options.includes(`Option ${number}`)) number++
    onChange([...options, `Option ${number}`])
    pendingFocus.current = { index: options.length, to: "input" }
  }

  function remove(index: number) {
    const next = options.filter((_, at) => at !== index)
    onChange(next)
    pendingFocus.current = next.length === 0 ? "add" : { index: Math.min(index, next.length - 1), to: "input" }
  }

  function move(index: number, by: -1 | 1) {
    const to = index + by
    if (to < 0 || to >= options.length) return
    const next = options.slice()
    next.splice(to, 0, next.splice(index, 1)[0]!)
    onChange(next)
    setSaid(`Moved ${nameOf(index)} to position ${to + 1} of ${options.length}`)
    pendingFocus.current = { index: to, to: by === -1 ? "up" : "down" }
  }

  return (
    <fieldset ref={root} aria-describedby={error ? `${uid}-error` : undefined} className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1 text-sm font-semibold text-text">Options</legend>
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
        {options.map((option, index) => {
          const problem = optionErrors[index]
          const first = index === 0
          const last = index === options.length - 1
          return (
            <li key={index} data-option={index} className="flex flex-col gap-1">
              <div className="flex items-center gap-0.5">
                <Input
                  aria-label={`Option ${index + 1}`}
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={problem ? `${uid}-option-${index}` : undefined}
                  value={option}
                  autoComplete="off"
                  className="mr-1 min-w-0 flex-1"
                  onChange={(event) => onChange(options.map((each, at) => (at === index ? event.target.value : each)))}
                />
                <Key
                  variant="ghost"
                  size="sm"
                  icon={<ArrowUpIcon className="size-4" />}
                  aria-label={`Move ${nameOf(index)} up`}
                  title="Move up"
                  aria-disabled={first || undefined}
                  data-move="up"
                  className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                  onClick={() => move(index, -1)}
                />
                <Key
                  variant="ghost"
                  size="sm"
                  icon={<ArrowDownIcon className="size-4" />}
                  aria-label={`Move ${nameOf(index)} down`}
                  title="Move down"
                  aria-disabled={last || undefined}
                  data-move="down"
                  className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                  onClick={() => move(index, 1)}
                />
                <Key variant="ghost" size="sm" icon={<XIcon className="size-4" />} aria-label={`Remove ${nameOf(index)}`} title="Remove" onClick={() => remove(index)} />
              </div>
              {problem ? (
                <p id={`${uid}-option-${index}`} className="text-sm text-danger">
                  {problem}
                </p>
              ) : null}
            </li>
          )
        })}
      </ol>
      {error ? (
        <p id={`${uid}-error`} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Key size="sm" icon={<PlusIcon className="size-4" />} data-add-option onClick={add}>
          Add option
        </Key>
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
    </fieldset>
  )
}

/** A group of radios or checkboxes under a legend, and what is wrong with the choice. */
function Choices({ legend, error, children }: { legend: string; error: string | undefined; children: ReactNode }) {
  const errorId = useId()
  return (
    <fieldset aria-describedby={error ? errorId : undefined} className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1 text-sm font-semibold text-text">{legend}</legend>
      {children}
      {error ? (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}

/** An on and off setting, with a line on what it does. */
function Toggle({
  label,
  description,
  checked,
  error,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  error: string | undefined
  onChange(on: boolean): void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-3">
        <span className="flex flex-col">
          <label htmlFor={id} className="text-sm font-semibold text-text">
            {label}
          </label>
          <small id={`${id}-description`} className="text-sm text-muted">
            {description}
          </small>
        </span>
        <Switch
          id={id}
          checked={checked}
          aria-describedby={[`${id}-description`, error ? `${id}-error` : null].filter(Boolean).join(" ")}
          aria-invalid={error ? true : undefined}
          onCheckedChange={onChange}
        />
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/**
 * The schema's issues about one field, taken by the input they belong to: `take(".options", "Options")` gives the
 * issue at the field's path plus ".options" in words, or undefined. What no input takes is left for `rest`.
 */
function issuesOfField(issues: readonly Issue[], path: string) {
  const mine = issues.filter((issue) => issue.path === path || issue.path.startsWith(`${path}.`))
  const taken = new Set<Issue>()
  return {
    take(suffix: string, label: string): string | undefined {
      const issue = mine.find((each) => each.path === path + suffix)
      if (!issue) return undefined
      taken.add(issue)
      return inWords(suffix, label, issue.message)
    },
    rest(): string[] {
      return mine.filter((issue) => !taken.has(issue)).map((issue) => `${issue.path.slice(path.length + 1)}: ${issue.message}`)
    },
  }
}

/** An issue as a sentence for the input it is shown by. The schema package's checks say "is a reserved name"; the shape checks speak for themselves. */
function inWords(suffix: string, label: string, message: string): string {
  const tooFew = message.startsWith("Too small")
  if (suffix === ".options" && tooFew) return "Add at least one option."
  if (suffix === ".allow" && tooFew) return "Allow at least one block."
  if (message.startsWith("there ")) return message.charAt(0).toUpperCase() + message.slice(1)
  if (/^[a-z]/.test(message)) return `${label} ${message}`
  return `${label}: ${message}`
}

/** What is wrong with a relation's collection, which the menu already shows by name. */
function toProblem(schema: SchemaDef, to: string): string {
  if (Object.keys(schema.collections).length === 0) return "Add a collection first."
  return to ? `There is no collection named "${to}".` : "Choose a collection."
}

/** Every block, and any name the allow list has that no block has (so it can be taken out). */
function allowChoices(schema: SchemaDef, allow: readonly string[]): { block: string; words: string }[] {
  const blocks = schema.blocks ?? {}
  const known = Object.entries(blocks).map(([block, def]) => ({ block, words: def.label ?? labelOf(block) }))
  const unknown = allow.filter((block) => !Object.hasOwn(blocks, block)).map((block) => ({ block, words: labelOf(block) }))
  return [...known, ...unknown]
}

/** Why a typed name can't be used for the field, or null. The rest of the rules show as the schema's own issues. */
function problemWith(value: string, taken: ReadonlySet<string>): string | null {
  if (unusableName(value)) return `Name in code ${BAD_NAME}`
  if (taken.has(value)) return `Another field is already called ${value}`
  return null
}
