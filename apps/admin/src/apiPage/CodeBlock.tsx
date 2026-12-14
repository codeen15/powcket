import { useId, useRef, useState } from "react"
import { Key } from "../components/Key.tsx"

const copyKeys = () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘C" : "Ctrl+C")

/**
 * Code with a heading and a Copy button. When the browser won't write to the clipboard (it is missing on a page that is
 * not secure, and can be refused), the code is selected and the person is told how to copy it.
 */
export function CodeBlock({ title, what, code }: { title: string; /** For the button's name, such as "SDK code". */ what: string; code: string }) {
  const id = useId()
  const box = useRef<HTMLPreElement>(null)
  // Kept with the code it was said about, so it goes away when the code changes.
  const [said, setSaid] = useState({ code: "", words: "" })

  async function copy() {
    try {
      if (!navigator.clipboard) throw new Error("No clipboard")
      await navigator.clipboard.writeText(code)
      setSaid({ code, words: "Copied" })
    } catch {
      if (box.current) window.getSelection()?.selectAllChildren(box.current)
      setSaid({ code, words: `Press ${copyKeys()} to copy` })
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-ctl-sm items-center gap-2">
        <h3 id={id} className="text-sm font-semibold">
          {title}
        </h3>
        <span className="flex-1" />
        {/* Always on the page, so the words are read out when they change. */}
        <span role="status" className="text-sm text-muted">
          {said.code === code ? said.words : ""}
        </span>
        <Key size="sm" aria-label={`Copy ${what}`} onClick={() => void copy()}>
          Copy
        </Key>
      </div>
      <pre ref={box} tabIndex={0} role="group" aria-labelledby={id} className={codeBox}>
        {code}
      </pre>
    </div>
  )
}

/** Shared with the response. It can be scrolled with the keyboard, so it takes the focus. */
export const codeBox =
  "overflow-auto rounded-md bg-surface-2 p-3 text-sm ring-1 ring-inset ring-line focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
