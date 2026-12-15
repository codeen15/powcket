export type DateFormat = "short" | "medium" | "long" | "year" | "iso"
/** A path between braces, such as {post.author.name} or {post.day | long}. `source` is as written. */
export type Path = {
  names: string[]
  format: DateFormat | undefined
  source: string
  /** What the path leads to, once the website was checked. Dates need it to be shown. */
  kind?: string
}
/** A piece of text, or a path that gives one. */
export type Part = string | Path

const FORMATS: readonly string[] = ["short", "medium", "long", "year", "iso"]
const NAME = "[A-Za-z_][A-Za-z0-9_]*"
const PATH = new RegExp(`^\\s*(${NAME}(?:\\.${NAME})*)\\s*(?:\\|\\s*([A-Za-z0-9_-]*)\\s*)?$`)

/** Splits text into text and paths. `\{` is a brace. A `}` on its own is text. */
export function parseText(text: string): { parts: Part[]; problems: { part: string; message: string }[] } {
  const parts: Part[] = []
  const problems: { part: string; message: string }[] = []
  let plain = ""
  let at = 0
  while (at < text.length) {
    const character = text[at]!
    if (character === "\\" && text[at + 1] === "{") {
      plain += "{"
      at += 2
      continue
    }
    if (character !== "{") {
      plain += character
      at++
      continue
    }
    const end = text.indexOf("}", at)
    const source = end === -1 ? text.slice(at) : text.slice(at, end + 1)
    const match = end === -1 ? null : PATH.exec(source.slice(1, -1))
    if (!match) problems.push({ part: source, message: '"{" starts a path, such as {news.title}. Write \\{ for a brace.' })
    else if (match[2] !== undefined && !FORMATS.includes(match[2]))
      problems.push({ part: source, message: `"${match[2]}" isn't a format. Use short, medium, long, year or iso.` })
    else {
      if (plain) parts.push(plain)
      plain = ""
      parts.push({ names: match[1]!.split("."), format: match[2] as DateFormat | undefined, source })
    }
    at += source.length
  }
  if (plain) parts.push(plain)
  return { parts, problems }
}

/** A path without braces, as in pw-if="article.cover", or null if it isn't one. */
export function parsePath(text: string): string[] | null {
  const match = PATH.exec(text)
  return match && match[2] === undefined ? match[1]!.split(".") : null
}
