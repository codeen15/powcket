import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { EditorContent, useEditor, useEditorState } from "@tiptap/react"
import type { Editor, JSONContent } from "@tiptap/react"
import { Link } from "@tiptap/extension-link"
import { StarterKit } from "@tiptap/starter-kit"
import { LinkSimpleIcon } from "@phosphor-icons/react/dist/csr/LinkSimple"
import { ListBulletsIcon } from "@phosphor-icons/react/dist/csr/ListBullets"
import { ListNumbersIcon } from "@phosphor-icons/react/dist/csr/ListNumbers"
import { QuotesIcon } from "@phosphor-icons/react/dist/csr/Quotes"
import { TextBIcon } from "@phosphor-icons/react/dist/csr/TextB"
import { TextHThreeIcon } from "@phosphor-icons/react/dist/csr/TextHThree"
import { TextHTwoIcon } from "@phosphor-icons/react/dist/csr/TextHTwo"
import { TextItalicIcon } from "@phosphor-icons/react/dist/csr/TextItalic"
import { Key } from "../components/Key.tsx"
import { Input } from "../components/ui/input.tsx"
import { Label } from "../components/ui/label.tsx"
import type { ControlAttributes } from "./FieldShell.tsx"

/** A rich text value: the editor's document, or null for none. */
export type RichTextValue = { type: "doc"; content?: unknown[] } | null | undefined

const LINK_REL = "noopener noreferrer nofollow"
const LINK_HELP = "Use a web address, an email (mailto:) or a path starting with /"

// A link goes to a web address, an email address or a path on this site, and nowhere else. Allowing only these
// shapes, instead of refusing known bad schemes, leaves no scheme that slips through by its spelling.
const ALLOWED_LINK = [/^https?:\/\/\S+$/i, /^mailto:\S+$/i, /^\/(?![\/\\])\S*$/]

/** Whether an address may be linked to. */
export function isAllowedLink(address: string): boolean {
  return ALLOWED_LINK.some((shape) => shape.test(address))
}

// Only the href is kept from a link. Everything else a pasted link carries (target, class, title) is dropped, and
// the rel is added when the link is drawn, so it is never stored.
const SafeLink = Link.extend({
  addAttributes() {
    return {
      href: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("href") },
    }
  },
}).configure({
  openOnClick: false,
  protocols: ["mailto"],
  isAllowedUri: (address) => isAllowedLink(address),
  shouldAutoLink: (address) => isAllowedLink(address),
  HTMLAttributes: { rel: LINK_REL },
})

// What a person can write is what the stored document can hold, so pasted content cannot bring in anything else.
const extensions = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    link: false,
    code: false,
    codeBlock: false,
    strike: false,
    underline: false,
    horizontalRule: false,
    dropcursor: false,
    gapcursor: false,
    trailingNode: false,
  }),
  SafeLink,
]

const toolbarKeys = "rounded-sm"

type Tool = { name: string; icon: ReactNode; active(editor: Editor): boolean; run(editor: Editor): void }

const tools: Tool[] = [
  { name: "Bold", icon: <TextBIcon />, active: (e) => e.isActive("bold"), run: (e) => e.chain().focus().toggleBold().run() },
  { name: "Italic", icon: <TextItalicIcon />, active: (e) => e.isActive("italic"), run: (e) => e.chain().focus().toggleItalic().run() },
  { name: "Heading 2", icon: <TextHTwoIcon />, active: (e) => e.isActive("heading", { level: 2 }), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { name: "Heading 3", icon: <TextHThreeIcon />, active: (e) => e.isActive("heading", { level: 3 }), run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { name: "Bulleted list", icon: <ListBulletsIcon />, active: (e) => e.isActive("bulletList"), run: (e) => e.chain().focus().toggleBulletList().run() },
  { name: "Numbered list", icon: <ListNumbersIcon />, active: (e) => e.isActive("orderedList"), run: (e) => e.chain().focus().toggleOrderedList().run() },
  { name: "Quote", icon: <QuotesIcon />, active: (e) => e.isActive("blockquote"), run: (e) => e.chain().focus().toggleBlockquote().run() },
]

/** The document to report: null when it holds no text, so an editor nobody wrote in is the same as no value. */
function valueOf(editor: Editor): RichTextValue {
  return editor.state.doc.textContent === "" ? null : (editor.getJSON() as RichTextValue)
}

/** A value as text that does not depend on the order of keys, so equal documents compare equal however they were built. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined)
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`
  }
  return JSON.stringify(value ?? null)
}

function LinkPanel({ editor, onClose }: { editor: Editor; onClose(): void }) {
  const [address, setAddress] = useState(() => (editor.getAttributes("link").href as string | undefined) ?? "")
  const [refused, setRefused] = useState(false)
  const linked = editor.isActive("link")
  const id = useId()
  const helpId = `${id}-help`

  function apply() {
    const href = address.trim()
    if (!isAllowedLink(href)) {
      setRefused(true)
      return
    }
    const chain = editor.chain().focus()
    if (linked) chain.extendMarkRange("link").setLink({ href }).run()
    else if (editor.state.selection.empty) chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run()
    else chain.setLink({ href }).run()
    onClose()
  }

  function remove() {
    editor.chain().focus().extendMarkRange("link").unsetLink().run()
    onClose()
  }

  return (
    <div
      className="flex flex-wrap items-end gap-2 border-b border-solid border-line-soft bg-surface-2 p-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation()
          onClose()
          editor.commands.focus()
        }
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Label htmlFor={id}>Link address</Label>
        <Input
          id={id}
          autoFocus
          value={address}
          placeholder="https://"
          aria-invalid={refused || undefined}
          aria-describedby={refused ? helpId : undefined}
          onChange={(event) => {
            setAddress(event.target.value)
            setRefused(false)
          }}
          // Enter applies from the address only. On a key it does what that key does.
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              apply()
            }
          }}
        />
      </div>
      <Key variant="primary" size="sm" onClick={apply}>
        Apply
      </Key>
      <Key size="sm" disabled={!linked} onClick={remove}>
        Remove
      </Key>
      {refused ? (
        <p id={helpId} role="alert" className="basis-full text-sm text-danger">
          {LINK_HELP}
        </p>
      ) : null}
    </div>
  )
}

function Toolbar({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState(false)
  // The editor does not re-render this component as the selection moves, so ask it which keys apply.
  const pressed = useEditorState({
    editor,
    selector: ({ editor }) => [...tools.map((tool) => tool.active(editor)), editor.isActive("link")],
    equalityFn: (a, b) => !!b && a.length === b.length && a.every((on, index) => on === b[index]),
  })
  return (
    <>
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-1 border-b border-solid border-line-soft p-1">
        {tools.map((tool, index) => (
          <Key
            key={tool.name}
            variant="ghost"
            size="sm"
            className={toolbarKeys}
            icon={tool.icon}
            aria-label={tool.name}
            title={tool.name}
            aria-pressed={pressed[index]}
            // Keep the selection in the text while a key is pressed.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => tool.run(editor)}
          />
        ))}
        <Key
          variant="ghost"
          size="sm"
          className={toolbarKeys}
          icon={<LinkSimpleIcon />}
          aria-label="Link"
          title="Link"
          aria-pressed={pressed[tools.length]}
          aria-expanded={linking}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (linking) editor.commands.focus()
            setLinking(!linking)
          }}
        />
      </div>
      {linking ? <LinkPanel editor={editor} onClose={() => setLinking(false)} /> : null}
    </>
  )
}

const contentLook =
  "min-h-24 px-2 py-1 text-base text-text outline-none [&>*+*]:mt-2 " +
  "[&_h2]:text-lg [&_h2]:font-bold [&_h3]:text-base [&_h3]:font-bold " +
  "[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li>*+*]:mt-1 " +
  "[&_blockquote]:border-l-(length:--edge-h) [&_blockquote]:border-solid [&_blockquote]:border-line-strong [&_blockquote]:pl-2 [&_blockquote]:text-muted " +
  "[&_strong]:font-bold [&_em]:italic [&_a]:text-accent-text [&_a]:underline"

export default function RichTextEditor({ value, onChange, control, labelId }: { value: RichTextValue; onChange(value: RichTextValue): void; control: ControlAttributes; labelId: string }) {
  const attributes = {
    id: control.id,
    role: "textbox",
    "aria-multiline": "true",
    "aria-labelledby": labelId,
    ...(control["aria-describedby"] ? { "aria-describedby": control["aria-describedby"] } : {}),
    ...(control["aria-invalid"] ? { "aria-invalid": "true" } : {}),
    ...(control["aria-required"] ? { "aria-required": "true" } : {}),
    class: contentLook,
  }
  // The editor is made once, so what it calls on an update has to be able to change under it.
  const report = useRef(onChange)
  useEffect(() => {
    report.current = onChange
  })
  const sent = useRef<string[]>([])
  const editor = useEditor({
    extensions,
    content: (value ?? undefined) as JSONContent | undefined,
    editorProps: { attributes },
    onUpdate: ({ editor }) => {
      const next = valueOf(editor)
      // Remember what was sent until the parent hands it back, so a late or out of order echo is not taken for news.
      sent.current.push(canonical(next))
      if (sent.current.length > 200) sent.current.shift()
      report.current(next)
    },
  })

  // The attributes follow the shell's: the editable element is the control that its label and issues describe.
  const key = JSON.stringify(attributes)
  useEffect(() => {
    editor?.setOptions({ editorProps: { attributes } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, key])

  // A value that changed from outside is shown without being reported back. One the editor itself sent is left alone,
  // even when it comes back after the person has typed more, or out of order, as a slow save would return it.
  useEffect(() => {
    if (!editor) return
    const incoming = canonical(value)
    const echoed = sent.current.indexOf(incoming)
    if (echoed >= 0) {
      sent.current.splice(0, echoed + 1)
      return
    }
    sent.current = []
    if (canonical(valueOf(editor)) === incoming) return
    editor.commands.setContent((value ?? "") as JSONContent | string, { emitUpdate: false })
  }, [editor, value])

  return (
    <div className="rounded-sm border border-solid border-line-strong bg-surface focus-within:outline-solid focus-within:outline-(length:--focus-w) focus-within:outline-offset-(length:--focus-w) focus-within:outline-focus has-[[aria-invalid=true]]:border-danger">
      {editor ? <Toolbar editor={editor} /> : null}
      <EditorContent editor={editor} />
    </div>
  )
}
