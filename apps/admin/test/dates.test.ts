import { expect, it } from "vitest"
import { fromInputValue, toInputValue, zoneName } from "../src/fields/dates.ts"

// These hold in whatever zone the tests run in: the expected values come from the Date API in that same zone.

/** A UTC time as the wall clock reads it here, from the zone's offset at that moment. */
const wallClock = (iso: string) => {
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

it("reads a local time as the browser's zone and gives UTC", () => {
  expect(fromInputValue("2026-12-13T00:00")).toBe(new Date(2026, 11, 13, 0, 0).toISOString())
  expect(fromInputValue("2026-07-01T09:15")).toBe(new Date(2026, 6, 1, 9, 15).toISOString())
})

it("shows a stored time in the browser's zone", () => {
  expect(toInputValue(new Date(2026, 11, 13, 0, 0).toISOString())).toBe("2026-12-13T00:00")
  expect(toInputValue("2026-12-12T16:00:00.000Z")).toBe(wallClock("2026-12-12T16:00:00.000Z"))
  expect(toInputValue("2026-06-30T23:30:00.000Z")).toBe(wallClock("2026-06-30T23:30:00.000Z"))
})

it("gives back the same time after a round trip", () => {
  for (const local of ["2026-03-01T23:45", "2026-12-13T00:00", "2026-08-15T12:05"]) expect(toInputValue(fromInputValue(local))).toBe(local)
  const iso = new Date(2026, 4, 20, 18, 40).toISOString()
  expect(fromInputValue(toInputValue(iso))).toBe(iso)
})

it("fills 00:00 when only a date is chosen", () => {
  expect(fromInputValue("2026-12-13")).toBe(new Date(2026, 11, 13).toISOString())
})

it("keeps seconds when it is given them", () => {
  expect(fromInputValue("2026-12-13T08:30:15")).toBe(new Date(2026, 11, 13, 8, 30, 15).toISOString())
})

it("is empty for nothing and for what is not a date", () => {
  expect(fromInputValue("")).toBeNull()
  expect(fromInputValue("tomorrow")).toBeNull()
  expect(fromInputValue("2026-13-45T00:00")).toBeNull()
  expect(fromInputValue("2026-04-31T00:00")).toBeNull()
  expect(toInputValue(null)).toBe("")
  expect(toInputValue("not a date")).toBe("")
})

it("names the zone", () => {
  expect(zoneName()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  expect(zoneName()).not.toBe("")
})
