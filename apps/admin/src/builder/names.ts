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
