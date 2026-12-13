import { useEffect, useRef } from "react"
import { LinkIcon } from "@phosphor-icons/react/dist/csr/Link"
import { Key } from "../components/Key.tsx"
import { Input } from "../components/ui/input.tsx"
import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"
import { slugify } from "./slug.ts"

/**
 * A slug is written from the field it follows until someone types in it. Typing stops that, and the link beside
 * the input starts it again. The slug is tidied when the input is left, so a half-typed one is not cut short.
 */
export function SlugInput({ name, field, value, onChange, issues, context }: FieldProps<string | null | undefined>) {
  const from = field.type === "slug" ? field.from : undefined
  const following = from !== undefined && context.following.has(name)
  const source = from === undefined ? undefined : context.entry[from]
  const derived = typeof source === "string" ? slugify(source) : ""
  const text = value ?? ""

  // Write the slug when what it follows changes. When it opens, only fill one that is empty, so a slug that is
  // already there (the server may have made it unique) is not rewritten.
  const last = useRef<string | null>(null)
  const latest = useRef({ text, onChange })
  latest.current = { text, onChange }
  useEffect(() => {
    const first = last.current === null
    last.current = derived
    if (!following || derived === latest.current.text) return
    if (first && latest.current.text !== "") return
    latest.current.onChange(derived)
  }, [following, derived])

  const sourceLabel = from === undefined ? "" : labelOf(from)
  return (
    <FieldShell
      label={labelOf(name)}
      required={field.required}
      issues={issues}
      hint={following ? `Follows ${sourceLabel.toLowerCase()}` : undefined}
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
              aria-label={`Follow ${sourceLabel}`}
              title={`Write the slug from ${sourceLabel.toLowerCase()} again`}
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
