const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * When something changed, for a table cell or a status line: "4 min ago" for under a day, otherwise a short date
 * such as "10 Dec" (with the year when it is not this one). Uses the browser's locale unless one is given.
 */
export function formatUpdated(iso: string, now: Date = new Date(), locale?: string): string {
  const at = new Date(iso)
  const age = now.getTime() - at.getTime()
  if (age < DAY) {
    const words = new Intl.RelativeTimeFormat(locale, { style: "short", numeric: "auto" })
    if (age < MINUTE) return words.format(0, "second")
    if (age < HOUR) return words.format(-Math.floor(age / MINUTE), "minute")
    return words.format(-Math.floor(age / HOUR), "hour")
  }
  return formatDay(iso, now, locale)
}

/** A short date such as "10 Dec", with the year when it is not this one. Uses the browser's locale unless one is given. */
export function formatDay(iso: string, now: Date = new Date(), locale?: string): string {
  const at = new Date(iso)
  const sameYear = at.getFullYear() === now.getFullYear()
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(at)
}

/** A time such as "09:12", with the day when it is not today: "12 Dec, 09:12". */
export function formatTime(iso: string, now: Date = new Date(), locale?: string): string {
  const at = new Date(iso)
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at)
  return at.toDateString() === now.toDateString() ? time : `${formatDay(iso, now, locale)}, ${time}`
}

/** How long until something happens, rounded up: "in 5 min". Under a minute, or when it's due, it is "in a moment". */
export function formatUntil(iso: string, now: Date = new Date(), locale?: string): string {
  const left = new Date(iso).getTime() - now.getTime()
  if (left < MINUTE) return "in a moment"
  const words = new Intl.RelativeTimeFormat(locale, { style: "short" })
  return left < HOUR ? words.format(Math.ceil(left / MINUTE), "minute") : words.format(Math.ceil(left / HOUR), "hour")
}
