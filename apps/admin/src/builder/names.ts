const MAX_NAME = 30

/**
 * A name for a type or field, made from the label the owner typed: "Café menu" becomes "cafeMenu".
 * Accents are dropped, and so is anything before the first letter ("123 Price" becomes "price").
 * Returns "" when the label has no letters a name can use.
 */
export function nameFromLabel(label: string): string {
  const words = label
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/['’]/g, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
  const joined = words
    .map((word, index) => {
      // "ID" and "API" are words in capitals, not camel case
      const plain = word === word.toUpperCase() ? word.toLowerCase() : word
      return index === 0 ? plain : plain.charAt(0).toUpperCase() + plain.slice(1)
    })
    .join("")
  const fromFirstLetter = joined.replace(/^[^A-Za-z]+/, "")
  return (fromFirstLetter.charAt(0).toLowerCase() + fromFirstLetter.slice(1)).slice(0, MAX_NAME)
}

/** Said under a saved type's or field's name in code. */
export const RENAME_NOTE = "Renaming keeps existing values. Code that uses the old name needs updating."

/** The schema package's own words for a name it refuses (packages/schema/src/parse.ts), after "Name in code". */
export const BAD_NAME = "must start with a lowercase letter and use up to 30 letters and digits"

/**
 * The name a new type's or field's label makes, with a number after it when `taken` has it (in any case, since
 * names that differ only by case clash). Null when the label makes none.
 */
export function followingName(label: string, taken: ReadonlySet<string>): string | null {
  const name = nameFromLabel(label)
  if (!name) return null
  const lower = new Set([...taken].map((each) => each.toLowerCase()))
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? "" : String(number)
    const candidate = name.slice(0, MAX_NAME - suffix.length) + suffix
    if (!lower.has(candidate.toLowerCase())) return candidate
  }
}

/** Whether a typed name must stay out of the schema: empty, or made to start with a digit, which JavaScript would put first. */
export function unusableName(value: string): boolean {
  return value === "" || /^[0-9]/.test(value)
}
