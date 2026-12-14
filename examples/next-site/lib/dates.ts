const format = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" })

/** A date such as "14 December 2026". */
export const formatDate = (date: string): string => format.format(new Date(date))
