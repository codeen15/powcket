/** A problem with the schema file itself. The message starts with the place, when there is one. */
export class SchemaFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SchemaFileError"
  }
}

export type SchemaSource = { schema: unknown; start: number; end: number }

const IDENTIFIER = /[\p{ID_Start}$_][\p{ID_Continue}$]*/uy
const NUMBER = /-?\d+(\.\d+)?([eE][+-]?\d+)?/y
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" }

/**
 * Reads the object given to `defineSchema(...)` without running the file, so checking a schema never
 * executes code. `start` and `end` are where that object sits in the text.
 */
export function readSchemaSource(text: string): SchemaSource {
  let at = 0

  const fail = (message: string, position = at): never => {
    const before = text.slice(0, position).split("\n")
    throw new SchemaFileError(`${before.length}:${before.at(-1)!.length + 1}: ${message}`)
  }

  const match = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at
    const found = pattern.exec(text)?.[0]
    if (found !== undefined) at += found.length
    return found
  }

  const skipComment = (): boolean => {
    if (text.startsWith("//", at)) {
      const end = text.indexOf("\n", at)
      at = end === -1 ? text.length : end
      return true
    }
    if (text.startsWith("/*", at)) {
      const end = text.indexOf("*/", at + 2)
      if (end === -1) fail("this comment is never closed")
      at = end + 2
      return true
    }
    return false
  }

  const skipSpace = () => {
    while (at < text.length) {
      if (/\s/.test(text[at]!)) at++
      else if (!skipComment()) return
    }
  }

  const isQuote = () => at < text.length && "\"'`".includes(text[at]!)

  const readString = (): string => {
    const start = at
    const quote = text[at++]!
    let value = ""
    while (at < text.length) {
      const char = text[at++]!
      if (char === quote) return value
      if (char === "\n" && quote !== "`") break
      if (char === "$" && text[at] === "{" && quote === "`") fail("only plain values are allowed here", start)
      if (char !== "\\") {
        value += char
        continue
      }
      const escape = text[at++] ?? ""
      const hex =
        escape === "x"
          ? match(/[\da-fA-F]{2}/y)
          : escape === "u"
            ? (match(/[\da-fA-F]{4}/y) ?? match(/\{[\da-fA-F]{1,6}\}/y)?.slice(1, -1))
            : undefined
      if (escape === "x" || escape === "u") {
        const code = hex === undefined ? Infinity : Number.parseInt(hex, 16)
        value += code <= 0x10ffff ? String.fromCodePoint(code) : fail("this escape isn't valid")
      } else if (escape === "\r" && text[at] === "\n") at++
      else if (escape !== "\n") value += ESCAPES[escape] ?? escape
    }
    return fail("this text is never closed", start)
  }

  const readValue = (): unknown => {
    skipSpace()
    if (text[at] === "{") return readObject()
    if (text[at] === "[") return readArray()
    if (isQuote()) return readString()
    const number = match(NUMBER)
    if (number !== undefined) return Number(number)
    const start = at
    const word = match(IDENTIFIER)
    if (word === "true" || word === "false") return word === "true"
    if (word === "null") return null
    return fail(start >= text.length ? "the file ends too early" : "only plain values are allowed here", start)
  }

  /** Reads items up to `close`, allowing a comma after the last one. */
  const readList = (close: string, readItem: () => void) => {
    at++
    for (;;) {
      skipSpace()
      if (text[at] === close) return void at++
      readItem()
      skipSpace()
      if (text[at] === ",") at++
      else if (text[at] !== close) fail(at >= text.length ? "the file ends too early" : `expected "," or "${close}"`)
    }
  }

  const readArray = (): unknown[] => {
    const items: unknown[] = []
    readList("]", () => void items.push(readValue()))
    return items
  }

  const readObject = (): Record<string, unknown> => {
    const object: Record<string, unknown> = {}
    readList("}", () => {
      const start = at
      const key = isQuote() ? readString() : match(IDENTIFIER)
      if (key === undefined) return fail("only plain values are allowed here", start)
      if (key === "__proto__") fail('"__proto__" can\'t be used as a name', start)
      if (Object.hasOwn(object, key)) fail(`"${key}" is already used in this object`, start)
      skipSpace()
      if (text[at] !== ":") fail('expected ":"')
      at++
      object[key] = readValue()
    })
    return object
  }

  let source: SchemaSource | undefined
  while (at < text.length) {
    const before = text[at - 1]
    if (skipComment()) continue
    if (isQuote()) {
      skipQuoted()
      continue
    }
    const start = at
    const word = match(IDENTIFIER)
    if (word === undefined) at++
    if (word !== "defineSchema" || before === ".") continue
    skipSpace()
    if (text[at] !== "(") continue
    if (source) fail("there is more than one defineSchema(...) in this file", start)
    at++
    skipSpace()
    const valueStart = at
    const schema = readValue()
    const end = at
    skipSpace()
    if (text[at] === ",") at++
    skipSpace()
    if (text[at] !== ")") fail('expected ")" after the schema')
    source = { schema, start: valueStart, end }
  }
  if (!source) throw new SchemaFileError("there is no defineSchema({ ... }) in this file")
  return source

  /** Skips text outside the schema, where templates may contain code. */
  function skipQuoted() {
    const quote = text[at++]!
    while (at < text.length && text[at] !== quote && (quote === "`" || text[at] !== "\n")) at += text[at] === "\\" ? 2 : 1
    at++
  }
}
