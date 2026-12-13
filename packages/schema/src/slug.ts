// No zod here: the admin's main chunk imports this, and the schema parser stays in the chunks that need it.

const MAX_SLUG = 80

/** Turns text into a URL-friendly slug, keeping letters from every script. Returns "" if nothing is left. */
export function slugify(text: string): string {
  const words = text
    .normalize("NFKD") // also spells out characters such as the trademark sign, so lowercase comes after
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-/, "")
  let end = Math.min(words.length, MAX_SLUG)
  if (end < words.length && /[\ud800-\udbff]/.test(words[end - 1]!)) end--
  return words.slice(0, end).replace(/-$/, "")
}
