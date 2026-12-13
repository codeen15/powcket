const pad = (n: number, width = 2) => String(n).padStart(width, "0")

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/

/** An ISO time as the value of a `datetime-local` input, in the browser's timezone. Empty for no date or a bad one. */
export function toInputValue(iso: string | null): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * What a `datetime-local` input holds, read in the browser's timezone, as a UTC ISO time. A date with no time
 * means the start of that day. Null for empty or for something that is not a date.
 */
export function fromInputValue(local: string): string | null {
  const match = LOCAL.exec(local.trim())
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])] as [number, number, number]
  const hour = Number(match[4] ?? 0)
  const minute = Number(match[5] ?? 0)
  const second = Number(match[6] ?? 0)
  const millis = Number((match[7] ?? "").padEnd(3, "0"))
  const date = new Date(0)
  date.setFullYear(year, month - 1, day)
  date.setHours(hour, minute, second, millis)
  // Day 31 of a 30-day month would roll over to the next month.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day || date.getHours() !== hour || date.getMinutes() !== minute) return null
  return date.toISOString()
}

/** The browser's timezone, such as "Asia/Kuala_Lumpur". */
export function zoneName(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}
