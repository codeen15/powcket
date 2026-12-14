import { useEffect, useRef } from "react"
import { LinkIcon } from "@phosphor-icons/react/dist/csr/Link"
import { Key } from "../components/Key.tsx"
import { Input } from "../components/ui/input.tsx"
import { labelInSentence, labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"
import { slugify } from "./slug.ts"

/**
 * A slug is written from the field it follows until someone types in it. Typing stops that, and the link beside
 * the input starts it again. The slug is tidied when the input is left, so a half-typed one is not cut short.
 */
export function SlugInput({ name, field, value, onChange, issues, context }: FieldProps<string | null | undefined>) {
  const from = field.type === "slug" ? field.from : undefined
  // A published entry keeps its address, so it no longer follows even if it was asked to.
  const following = from !== undefined && !context.published && context.following.has(name)
  const source = from === undefined ? undefined : context.entry[from]
  const derived = typeof source === "string" ? slugify(source) : ""
  const text = value ?? ""

  // Write the slug when what it follows changes. When it opens, only fill one that is empty, so a slug that is
  // already there (the server may have made it unique) is not rewritten. The previous source is kept in a ref so
  // that React running this effect twice on open (StrictMode) does not count as a change.
  const previous = useRef<string | null>(null)
  const latest = useRef({ text, onChange })
  latest.current = { text, onChange }
  useEffect(() => {
    const before = previous.current
    previous.current = derived
    if (!following) return
    const changed = before !== null && before !== derived
    const opening = before === null && latest.current.text === ""
    if ((changed || opening) && derived !== latest.current.text) latest.current.onChange(derived)
  }, [following, derived])

  const sourceField = from === undefined ? undefined : context.fields?.[from]
  return (
    <FieldShell
      label={labelOf(name, field)}
      required={field.required}
      issues={issues}
      hint={following ? `Follows ${labelInSentence(from, sourceField)}` : undefined}
    >
      {(control) => (
        <div className="flex items-center gap-2">
          <Input
            {...control}
            className="font-mono"
            value={text}
            onChange={(event) => {
              if (following) context.setFollowing(name, false)
              onChange(event.target.value)
            }}
            onBlur={() => {
              const tidy = slugify(text)
              if (tidy !== text) onChange(tidy)
            }}
          />
          {from !== undefined && !following && !context.published ? (
            <Key
              size="md"
              icon={<LinkIcon />}
              aria-label={`Follow ${labelOf(from, sourceField)}`}
              title={`Write the slug from ${labelInSentence(from, sourceField)} again`}
              onClick={() => {
                context.setFollowing(name, true)
                onChange(derived)
              }}
            />
          ) : null}
        </div>
      )}
    </FieldShell>
  )
}
