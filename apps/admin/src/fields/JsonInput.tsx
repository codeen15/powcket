import { useState } from "react"
import { Textarea } from "../components/ui/textarea.tsx"
import { labelOf } from "../schema/label.ts"
import { FieldShell, type FieldProps } from "./FieldShell.tsx"

const SPACE = " \t\n\r"
const ESCAPES = '"\\/bfnrt'
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y

/**
 * Where JSON stops being valid: the offset of the first character that does not belong, or the length of the text
 * if it ends too soon. Null if it is valid. Parser messages differ between browsers and often leave the position
 * out, so this finds it the same way everywhere.
 */
export function jsonErrorAt(text: string): number | null {
  let i = 0
  const bad = (): never => {
    throw i
  }
  const skip = () => {
    while (i < text.length && SPACE.includes(text[i]!)) i++
  }
  const expect = (char: string) => {
    if (text[i] !== char) bad()
    i++
  }
  const string = () => {
    expect('"')
    for (;;) {
      const char = text[i]
      if (char === undefined || char < " ") bad()
      i++
      if (char === '"') return
      if (char === "\\") {
        const escape = text[i]
        if (escape === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) {
            i++
            while (/[0-9a-fA-F]/.test(text[i] ?? "")) i++
            bad()
          }
          i += 5
        } else if (escape !== undefined && ESCAPES.includes(escape)) i++
        else bad()
      }
    }
  }
  const value = (): void => {
    skip()
    const char = text[i]
    if (char === "{") {
      i++
      skip()
      if (text[i] === "}") {
        i++
        return
      }
      for (;;) {
        skip()
        string()
        skip()
        expect(":")
        value()
        skip()
        if (text[i] === ",") i++
        else {
          expect("}")
          return
        }
      }
    } else if (char === "[") {
      i++
      skip()
      if (text[i] === "]") {
        i++
        return
      }
      for (;;) {
        value()
        skip()
        if (text[i] === ",") i++
        else {
          expect("]")
          return
        }
      }
    } else if (char === '"') string()
    else {
      for (const word of ["true", "false", "null"]) {
        if (text.startsWith(word, i)) {
          i += word.length
          return
        }
      }
      NUMBER.lastIndex = i
      const number = NUMBER.exec(text)
      if (!number) bad()
      i += number![0].length
    }
  }
  try {
    value()
    skip()
    if (i < text.length) bad()
    return null
  } catch (error) {
    // Anything but a position (such as nesting too deep to follow) leaves the place unknown.
    return typeof error === "number" ? error : null
  }
}

/** The message for text that is not JSON, naming the line when it can. */
export function jsonProblem(text: string, reason: string): string {
  const at = jsonErrorAt(text)
  if (at === null) return `Not valid JSON: ${reason}`
  const line = text.slice(0, at).split("\n").length
  return `Not valid JSON: ${at >= text.length ? "Unexpected end" : "Unexpected token"} at line ${line}`
}

const format = (value: unknown) => (value === null || value === undefined ? "" : JSON.stringify(value, null, 2))

/**
 * JSON as text. The text is kept here while it is being typed, so half-written JSON is not lost, and the value is
 * only sent on when it parses.
 */
export function JsonInput({ name, field, value, onChange, issues }: FieldProps<unknown>) {
  const [text, setText] = useState(() => format(value))
  const [problem, setProblem] = useState<string | null>(null)
  // The last value this input sent, so that a value coming from outside can be told from our own.
  const [sent, setSent] = useState(value)
  if (value !== sent && format(value) !== format(sent)) {
    setSent(value)
    setText(format(value))
    setProblem(null)
  }
  return (
    <FieldShell label={labelOf(name, field)} required={field.required} issues={problem ? [problem, ...issues] : issues}>
      {(control) => (
        <Textarea
          {...control}
          rows={6}
          spellCheck={false}
          resize="y"
          className="font-mono"
          value={text}
          onChange={(event) => {
            const next = event.target.value
            setText(next)
            if (next.trim() === "") {
              setProblem(null)
              setSent(null)
              onChange(null)
              return
            }
            try {
              const parsed: unknown = JSON.parse(next)
              setProblem(null)
              setSent(parsed)
              onChange(parsed)
            } catch (error) {
              setProblem(jsonProblem(next, error instanceof Error ? error.message : "it could not be read"))
            }
          }}
        />
      )}
    </FieldShell>
  )
}
