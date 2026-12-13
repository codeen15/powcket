import { useEffect, useId, useRef, useState } from "react"
import { Key } from "../components/Key.tsx"
import { Input } from "../components/ui/input.tsx"
import { Label } from "../components/ui/label.tsx"

const copyKeys = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘C" : "Ctrl+C")

/**
 * A secret the server will not show again, such as an invite link or a token: a read-only text box, a Copy button,
 * and the note, which says it can't be shown again. When the browser won't write to the clipboard (it is missing
 * on a page that is not secure, and can be refused), the text is selected and the person is told how to copy it.
 */
export function ShowOnce({ label, value, note }: { label: string; value: string; note: string }) {
  const id = useId()
  const box = useRef<HTMLInputElement>(null)
  const [said, setSaid] = useState("")

  // The secret is what the person came for, so it is selected, ready to copy, as soon as it appears.
  useEffect(() => {
    box.current?.focus()
    box.current?.select()
  }, [])

  async function copy() {
    try {
      if (!navigator.clipboard) throw new Error("No clipboard")
      await navigator.clipboard.writeText(value)
      setSaid("Copied")
    } catch {
      box.current?.focus()
      box.current?.select()
      setSaid(`Press ${copyKeys()} to copy`)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input ref={box} id={id} readOnly value={value} aria-describedby={`${id}-note`} onFocus={(event) => event.currentTarget.select()} className="font-mono" />
        <Key variant="primary" onClick={copy}>
          Copy
        </Key>
      </div>
      {/* Always on the page, so the words are read out when they change. */}
      <p role="status" className="min-h-5 text-sm text-muted">
        {said}
      </p>
      <p id={`${id}-note`} className="text-sm">
        {note}
      </p>
    </div>
  )
}
