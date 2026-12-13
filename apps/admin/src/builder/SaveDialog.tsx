import type { BlockDef, EntityDef, SchemaDef } from "@powcket/schema"
import { useId, useState, type ReactNode } from "react"
import type { Loss, PlanView } from "../api/schema.ts"
import { Key } from "../components/Key.tsx"
import { Field } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { labelOf } from "../schema/label.ts"

type Type = EntityDef | BlockDef

/** Losing more entries than this also needs the type's name typed. */
const MANY_ENTRIES = 10

/**
 * What saving would do, from the server's dry run, and the step that confirms it. Lost content needs "Delete this
 * content" ticked, and when more than 10 entries are affected, the name of the type the first loss is in. Anything
 * blocked keeps the change from being saved at all.
 */
export function SaveDialog({
  plan,
  base,
  current,
  notice,
  error,
  busy,
  onConfirm,
  onCancel,
}: {
  plan: PlanView
  /** The saved schema, which the plan's paths name. */
  base: SchemaDef
  /** The working copy, for the labels the person gave. */
  current: SchemaDef
  /** Why the summary changed since the person last saw it. */
  notice: string | null
  /** Why the last try to save failed, when trying again could help. */
  error: string | null
  busy: boolean
  onConfirm(): void
  onCancel(): void
}) {
  const title = useId()
  const reason = useId()
  const [ticked, setTicked] = useState(false)
  const [typed, setTyped] = useState("")
  // A new summary asks again
  const [seen, setSeen] = useState(plan)
  if (seen !== plan) {
    setSeen(plan)
    setTicked(false)
    setTyped("")
  }

  const { changes, losses, blocked, warnings } = plan
  const total = losses.reduce((sum, loss) => sum + loss.entries, 0)
  const owner = losses[0] ? ownerOf(losses[0].path, base, current) : null
  const needsName = owner !== null && total > MANY_ENTRIES
  const nameMatches = owner !== null && [owner.name, owner.words].some((each) => each.toLowerCase() === typed.trim().toLowerCase())
  const confirmed = losses.length === 0 || (ticked && (!needsName || nameMatches))
  const canSave = !busy && blocked.length === 0 && confirmed

  return (
    <Dialog labelledBy={title} onClose={onCancel}>
      <h2 id={title} className="text-lg font-semibold">
        Save changes?
      </h2>
      {notice ? (
        <p role="alert" className="font-semibold">
          {notice}
        </p>
      ) : null}
      <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
        <Section title="Changes" items={changes} />
        <Section title="Content that will be lost" items={losses.map((loss) => describeLoss(loss, base, current))} />
        <Section title="Content that has to be fixed first" items={blocked.map((loss) => describeLoss(loss, base, current))} />
        <Section title="Warnings" items={warnings} />
      </div>

      {losses.length > 0 && blocked.length === 0 ? (
        <div className="flex flex-col gap-2 rounded-sm border border-solid border-danger p-3">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={ticked} onChange={(event) => setTicked(event.target.checked)} className={checkbox} />
            Delete this content
          </label>
          {owner && needsName ? (
            <Field label={confirmLabel(owner)}>
              <Input value={typed} autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} />
            </Field>
          ) : null}
        </div>
      ) : null}

      {blocked.length > 0 ? (
        <p id={reason} className="text-sm">
          Fix the content listed above first, then save again.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <Key data-autofocus onClick={onCancel}>
          Cancel
        </Key>
        <Key
          variant={losses.length > 0 ? "danger" : "primary"}
          disabled={!canSave}
          aria-describedby={blocked.length > 0 ? reason : undefined}
          onClick={onConfirm}
        >
          {busy ? "Saving…" : "Save changes"}
        </Key>
      </div>
    </Dialog>
  )
}

/**
 * Says that a save can't go ahead because the content types changed elsewhere, and offers to load them again, which
 * drops the unsaved changes. Without `onKeep`, Reload is the only way on.
 */
export function ReloadDialog({
  message,
  error,
  busy,
  onReload,
  onKeep,
}: {
  message: string
  error: string | null
  busy: boolean
  onReload(): void
  onKeep?: () => void
}) {
  const title = useId()
  return (
    <Dialog labelledBy={title} onClose={() => (busy ? undefined : onKeep?.())}>
      <h2 id={title} className="text-lg font-semibold">
        The content types changed
      </h2>
      <p>{message}</p>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {onKeep ? (
          <Key data-autofocus disabled={busy} onClick={onKeep}>
            Keep editing
          </Key>
        ) : null}
        <Key variant="primary" disabled={busy} onClick={onReload}>
          Reload
        </Key>
      </div>
    </Dialog>
  )
}

const checkbox =
  "size-4 accent-accent focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus"

function Section({ title, items }: { title: string; items: ReactNode[] }) {
  const id = useId()
  if (items.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="font-semibold">
        {title}
      </h3>
      <ul className="list-disc pl-5">
        {items.map((item, at) => (
          <li key={at}>{item}</li>
        ))}
      </ul>
    </section>
  )
}

/** A loss in words: "Category on News, 3 entries: will be deleted". */
export function describeLoss({ path, message, entries }: Loss, base: SchemaDef, current: SchemaDef): string {
  return `${placeOf(path, base, current)}, ${entries === 1 ? "1 entry" : `${entries} entries`}: ${message}`
}

/** A schema path such as "collections.news.fields.category" in words, as "Category on News", with the labels the person gave. */
export function placeOf(path: string, base: SchemaDef, current: SchemaDef): string {
  const [, , , fieldName] = path.split(".")
  const owner = ownerOf(path, base, current)
  if (fieldName === undefined) return owner.words
  const saved = owner.saved && Object.hasOwn(owner.saved.fields, fieldName) ? owner.saved.fields[fieldName] : undefined
  const now = saved?.id !== undefined && owner.now ? Object.values(owner.now.fields).find((field) => field.id === saved.id) : undefined
  const field = now ?? saved
  return `${field?.label ?? labelOf(fieldName)} on ${owner.words}`
}

type Owner = { name: string; words: string; saved: Type | undefined; now: Type | undefined }

/**
 * The type a schema path is in. The path names it as saved, and the working copy may have renamed or relabelled it
 * since, so it is found there by id. A type the working copy deleted keeps its saved name.
 */
function ownerOf(path: string, base: SchemaDef, current: SchemaDef): Owner {
  const [group, typeName = path] = path.split(".")
  if (group !== "collections" && group !== "singletons" && group !== "blocks")
    return { name: typeName, words: labelOf(typeName), saved: undefined, now: undefined }
  const savedTypes: Readonly<Record<string, Type>> = base[group] ?? {}
  const currentTypes: Readonly<Record<string, Type>> = current[group] ?? {}
  const saved = Object.hasOwn(savedTypes, typeName) ? savedTypes[typeName] : undefined
  const found =
    saved?.id !== undefined
      ? Object.entries(currentTypes).find(([, type]) => type.id === saved.id)
      : Object.hasOwn(currentTypes, typeName)
        ? ([typeName, currentTypes[typeName]!] as const)
        : undefined
  const name = found?.[0] ?? typeName
  const now = found?.[1]
  return { name, words: (now ?? saved)?.label ?? labelOf(name), saved, now }
}

/** Says what to type: the type's label, and its name in code when that reads differently. */
function confirmLabel(owner: Owner): string {
  if (owner.words.toLowerCase() === owner.name.toLowerCase()) return `To confirm, type ${owner.words}`
  return `To confirm, type ${owner.words} or its name in code, ${owner.name}`
}
