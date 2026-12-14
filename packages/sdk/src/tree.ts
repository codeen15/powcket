// The walker behind @powcket/sdk/richtext and <RichText>. It is not in the package's exports, so its shape can change.
import type { RichText } from "@powcket/schema"

/** A piece of rendered rich text: plain text, or an element with its attributes and children. */
export type Tree = string | { tag: string; attrs: Record<string, string | number>; children: Tree[] }

type Node = Record<string, unknown>

const LINK_REL = "noopener noreferrer nofollow"

// The same addresses the admin's editor lets people link to: a web address, an email address or a path on this site.
// Anything else, such as "javascript:" or "//other.example", keeps only its text.
const ALLOWED_LINK = [/^https?:\/\/\S+$/i, /^mailto:\S+$/i, /^\/(?![\/\\])\S*$/]

/** Whether an address may be linked to: an http(s) address, a mailto: address, or a path on the site. */
export function isAllowedLink(address: string): boolean {
  return ALLOWED_LINK.some((shape) => shape.test(address))
}

/** The rendered pieces of a rich text field, shared by toHTML and the React component. Not part of the public API. */
export function toTree(value: RichText | null | undefined): Tree[] {
  return value ? children(value.content) : []
}

function children(content: unknown): Tree[] {
  return Array.isArray(content) ? content.flatMap(render) : []
}

function element(tag: string, children: Tree[], attrs: Record<string, string | number> = {}): Tree {
  return { tag, attrs, children }
}

function render(node: unknown): Tree[] {
  if (!isNode(node)) return []
  const inner = children(node.content)
  switch (node.type) {
    case "text":
      return typeof node.text === "string" ? [withMarks(node.text, node.marks)] : []
    case "paragraph":
      return [element("p", inner)]
    case "heading":
      return [element(attribute(node, "level") === 3 ? "h3" : "h2", inner)]
    case "bulletList":
      return [element("ul", inner)]
    case "orderedList": {
      const start = attribute(node, "start")
      return [element("ol", inner, Number.isInteger(start) && start !== 1 ? { start: start as number } : {})]
    }
    case "listItem":
      return [element("li", inner)]
    case "blockquote":
      return [element("blockquote", inner)]
    case "hardBreak":
      return [element("br", [])]
    default:
      return inner
  }
}

function withMarks(text: string, marks: unknown): Tree {
  if (!Array.isArray(marks)) return text
  return marks.reduce<Tree>((inner, mark) => {
    if (!isNode(mark)) return inner
    switch (mark.type) {
      case "bold":
        return element("strong", [inner])
      case "italic":
        return element("em", [inner])
      case "link": {
        const href = attribute(mark, "href")
        return typeof href === "string" && isAllowedLink(href) ? element("a", [inner], { href, rel: LINK_REL }) : inner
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
