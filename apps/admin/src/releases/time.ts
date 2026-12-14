import { fromInputValue } from "../fields/dates.ts"
import { formatDay } from "../format/updated.ts"

/**
 * "2026-03-16T09:00" in the browser's timezone, as an ISO time with the offset of that day. Null for something that
 * isn't a time, or for one that is skipped when the clocks go forward.
 */
export function localToIso(local: string): string | null {
  const utc = fromInputValue(local)
  if (utc === null) return null
  const date = new Date(utc)
  const minutes = -date.getTimezoneOffset()
  const two = (n: number) => String(n).padStart(2, "0")
  const offset = `${minutes < 0 ? "-" : "+"}${two(Math.floor(Math.abs(minutes) / 60))}:${two(Math.abs(minutes) % 60)}`
  return new Date(date.getTime() + minutes * 60_000).toISOString().slice(0, 19) + offset
}

/** When a release goes out, such as "Mon 16 Mar, 09:00 (GMT+8)". Uses the browser's timezone, and its locale unless one is given. */
export function formatScheduled(iso: string, now: Date = new Date(), locale?: string): string {
  const at = new Date(iso)
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(at)
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at)
  const parts = new Intl.DateTimeFormat(locale, { hour: "2-digit", timeZoneName: "short" }).formatToParts(at)
  const zone = parts.find(({ type }) => type === "timeZoneName")?.value
  return `${weekday} ${formatDay(iso, now, locale)}, ${time} (${zone})`
}
