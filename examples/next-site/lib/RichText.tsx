import { Fragment, type ReactNode } from "react"
import type { RichText as RichTextValue } from "@powcket/schema"

type Node = Record<string, unknown>

// The same addresses the admin's editor lets people link to: a web address, an email address or a path on this site.
// Anything else, such as "javascript:" or "//other.example", is shown as plain text.
const ALLOWED_LINK = [/^https?:\/\/\S+$/i, /^mailto:\S+$/i, /^\/(?![\/\\])\S*$/]

/** Whether an address may be linked to. */
export function isAllowedLink(address: string): boolean {
  return ALLOWED_LINK.some((shape) => shape.test(address))
}

/**
 * Renders a rich text field: the document the admin's editor writes. It builds React elements, so text is never read
 * as HTML. A node or mark it doesn't know keeps its text, so content written with a newer editor still shows.
 */
export function RichText({ value }: { value: RichTextValue | null | undefined }): ReactNode {
  return value ? children(value.content) : null
}

function children(content: unknown): ReactNode {
  if (!Array.isArray(content)) return null
  return content.map((node, index) => <Fragment key={index}>{render(node)}</Fragment>)
}

function render(node: unknown): ReactNode {
  if (!isNode(node)) return null
  const inner = children(node.content)
  switch (node.type) {
    case "text":
      return typeof node.text === "string" ? withMarks(node.text, node.marks) : null
    case "paragraph":
      return <p>{inner}</p>
    case "heading":
      return attribute(node, "level") === 3 ? <h3>{inner}</h3> : <h2>{inner}</h2>
    case "bulletList":
      return <ul>{inner}</ul>
    case "orderedList": {
      const start = attribute(node, "start")
      return <ol start={typeof start === "number" && start !== 1 ? start : undefined}>{inner}</ol>
    }
    case "listItem":
      return <li>{inner}</li>
    case "blockquote":
      return <blockquote>{inner}</blockquote>
    case "hardBreak":
      return <br />
    default:
      return inner
  }
}

function withMarks(text: string, marks: unknown): ReactNode {
  if (!Array.isArray(marks)) return text
  return marks.reduce<ReactNode>((inner, mark) => {
    if (!isNode(mark)) return inner
    switch (mark.type) {
      case "bold":
        return <strong>{inner}</strong>
      case "italic":
        return <em>{inner}</em>
      case "link": {
        const href = attribute(mark, "href")
        if (typeof href !== "string" || !isAllowedLink(href)) return inner
        return (
          <a href={href} rel="noopener noreferrer nofollow">
            {inner}
          </a>
        )
      }
      default:
        return inner
    }
  }, text)
}

function attribute(node: Node, name: string): unknown {
  return isNode(node.attrs) ? node.attrs[name] : undefined
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
