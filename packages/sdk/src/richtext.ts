import type { RichText } from "@powcket/schema"
import { toTree, type Tree } from "./tree.ts"

export { isAllowedLink } from "./tree.ts"

/**
 * Renders a rich text field, the document the admin's editor writes, to HTML. Text and addresses are escaped, links
 * go only to web addresses, email addresses and paths on the site, and a node or mark it doesn't know keeps its text,
 * so content written with a newer editor still shows. Empty (null or undefined) gives "".
 */
export function toHTML(value: RichText | null | undefined): string {
  return toTree(value).map(serialize).join("")
}

function serialize(tree: Tree): string {
  if (typeof tree === "string") return escape(tree)
  const attrs = Object.entries(tree.attrs)
    .map(([name, value]) => ` ${name}="${escape(String(value))}"`)
    .join("")
  if (tree.tag === "br") return `<br${attrs}>`
  return `<${tree.tag}${attrs}>${tree.children.map(serialize).join("")}</${tree.tag}>`
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" }

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ENTITIES[character]!)
}
