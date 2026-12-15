import { parseFragment, type DefaultTreeAdapterTypes, type ParserError } from "parse5"
import { sortProblems, type Place, type Problem } from "./problems.ts"

/** `name` is lowercase, as HTML reads it. `written` is the name as it is in the file. `bare` is a name with no value, such as disabled. */
export type Attribute = { name: string; written: string; value: string; bare: boolean; place: Place }
export type ElementNode = { kind: "element"; tag: string; attributes: Attribute[]; children: HtmlNode[]; place: Place }
export type TextNode = {
  kind: "text"
  text: string
  /** Inside <script> or <style>, where text means something else. */
  raw: boolean
  place: Place
  /** Where a part of the text is, or where the text starts if that can't be told, as with entities. */
  placeOf(part: string): Place
}
export type HtmlNode = ElementNode | TextNode

type Parsed = DefaultTreeAdapterTypes.ChildNode
type ParsedElement = DefaultTreeAdapterTypes.Element
type Range = { startOffset: number; endOffset: number }

/** Elements that never have a closing tag. */
export const VOID_TAGS: ReadonlySet<string> = new Set(
  "area base br col embed hr img input link meta source track wbr".split(" "),
)
const RAW_TAGS: ReadonlySet<string> = new Set(["script", "style"])
const HTML = "http://www.w3.org/1999/xhtml"
const SELF_CLOSING = "non-void-html-element-start-tag-with-trailing-solidus"

/**
 * Reads a piece of HTML, with the place of everything in it. A parser repairs mistakes without saying so, and then
 * the page isn't what was written. Those are reported instead.
 */
export function parseHtml(file: string, text: string): { nodes: HtmlNode[]; problems: Problem[] } {
  const placeAt = placesIn(file, text)
  const problems: Problem[] = []
  const report = (offset: number, message: string) => void problems.push({ ...placeAt(offset), message })

  const errors: ParserError[] = []
  const fragment = parseFragment(text, {
    sourceCodeLocationInfo: true,
    scriptingEnabled: false, // otherwise what is in <noscript> would be text
    onParseError: (error) => void errors.push(error),
  })
  const closesItself = errors.filter((error) => error.code === SELF_CLOSING).map((error) => error.startOffset)

  /** What was read already, so that looking for tags the parser dropped skips it. */
  const known: Range[] = []

  const convertAll = (parsed: Parsed[], parent: ParsedElement | undefined): HtmlNode[] => {
    const nodes: HtmlNode[] = []
    parsed.forEach((node, n) => {
      const converted = convert(node, parent, parsed, n)
      if (converted) nodes.push(converted)
    })
    return nodes
  }

  const convert = (node: Parsed, parent: ParsedElement | undefined, siblings: Parsed[], n: number): HtmlNode | null => {
    const at = node.sourceCodeLocation
    if (node.nodeName === "#comment") {
      if (at) known.push(at)
      return null
    }
    if (at && movedFrom(siblings, at)) {
      report(
        at.startOffset,
        "tagName" in node
          ? `<${node.tagName}> can't be here: HTML moves it out of the <table>. Repeat a <tr> instead, with pw-each.`
          : "This text can't be here: HTML moves it out of the <table>. Put it in a <td>.",
      )
      if (!("tagName" in node)) return null
    }
    if ("tagName" in node) return convertElement(node, parent, siblings, n)
    if (!("value" in node)) return null // a doctype
    const start = at?.startOffset ?? 0
    const source = text.slice(start, at?.endOffset ?? start)
    const raw = parent !== undefined && RAW_TAGS.has(parent.tagName)
    const placeOf = (part: string) => placeAt(start + Math.max(0, source.indexOf(part)))
    return { kind: "text", text: node.value, raw, place: placeAt(start), placeOf }
  }

  const convertElement = (node: ParsedElement, parent: ParsedElement | undefined, siblings: Parsed[], n: number): HtmlNode | null => {
    const at = node.sourceCodeLocation
    if (!at) {
      // Only tables get elements that nobody wrote and that belong there. The rest comes from a stray closing tag.
      if (!["tbody", "tr", "colgroup"].includes(node.tagName)) {
        const ender = node.tagName === "p" ? endedBy(siblings, n) : undefined
        if (ender) report(ender.sourceCodeLocation!.startOffset, `<${ender.tagName}> can't be inside <p>: HTML ends the paragraph before it.`)
        return null
      }
    } else if (at.startTag) {
      known.push(RAW_TAGS.has(node.tagName) ? at : at.startTag)
      const { startOffset, endOffset } = at.startTag
      if (node.namespaceURI === HTML && closesItself.some((offset) => offset >= startOffset && offset < endOffset))
        report(startOffset, `<${node.tagName}> needs a closing tag. HTML has no <${node.tagName} />.`)
    }
    const place = at ? placeAt(at.startOffset) : placeAt(parent?.sourceCodeLocation?.startOffset ?? 0)
    const content = "content" in node ? (node.content as DefaultTreeAdapterTypes.DocumentFragment) : node
    return {
      kind: "element",
      tag: node.tagName,
      attributes: node.attrs.map(({ prefix, name, value }) => {
        const whole = prefix ? `${prefix}:${name}` : name
        const from = at?.attrs?.[whole] ?? at?.attrs?.[whole.toLowerCase()]
        const written = from ? text.slice(from.startOffset, from.startOffset + whole.length) : whole
        const bare = from ? from.endOffset - from.startOffset === whole.length : value === ""
        return { name: whole, written, value, bare, place: from ? placeAt(from.startOffset) : place }
      }),
      children: convertAll(content.childNodes, node),
      place,
    }
  }

  const nodes = convertAll(fragment.childNodes, undefined)
  for (const { tag, offset } of droppedTags(text, known))
    report(offset, `<${tag}> isn't written here. powcket adds it around the page.`)
  return { nodes, problems: sortProblems(problems) }
}

/** Whether a node was written inside a table that is now next to it. */
function movedFrom(siblings: Parsed[], { startOffset, endOffset }: Range): boolean {
  return siblings.some((sibling) => {
    const at = sibling.nodeName === "table" ? sibling.sourceCodeLocation : undefined
    return at != null && at.startOffset < startOffset && endOffset <= at.endOffset
  })
}

/** The element that ended the paragraph whose closing tag made the empty one at `n`. */
function endedBy(siblings: Parsed[], n: number): ParsedElement | undefined {
  const isElement = (node: Parsed): node is ParsedElement => "tagName" in node && node.sourceCodeLocation != null
  const start = siblings.slice(0, n).findLastIndex((node) => node.nodeName === "p" && isElement(node))
  if (start === -1 || (siblings[start] as ParsedElement).sourceCodeLocation!.endTag) return undefined
  return siblings.slice(start + 1, n).find(isElement)
}

/** A parser skips these in the middle of a page, along with their attributes. */
function droppedTags(text: string, known: Range[]): { tag: string; offset: number }[] {
  return [...text.matchAll(/<(html|head|body)(?=[\s/>])/gi)]
    .filter(({ index }) => !known.some(({ startOffset, endOffset }) => index >= startOffset && index < endOffset))
    .map(({ index, 1: tag }) => ({ tag: tag!.toLowerCase(), offset: index }))
}

/** Turns an offset in a text into a line and column. */
function placesIn(file: string, text: string): (offset: number) => Place {
  const starts = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)]
  return (offset) => {
    const line = starts.findLastIndex((start) => start <= offset)
    return { file, line: line + 1, column: offset - starts[line]! + 1 }
  }
}
