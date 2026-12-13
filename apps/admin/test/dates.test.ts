// Before anything uses a Date, so the conversions below run in a known zone.
process.env.TZ = "Asia/Kuala_Lumpur"

import { expect, it } from "vitest"
import { fromInputValue, toInputValue, zoneName } from "../src/fields/dates.ts"

it("reads a local time as the browser's zone and gives UTC", () => {
  expect(fromInputValue("2026-12-13T00:00")).toBe("2026-12-12T16:00:00.000Z")
})

it("shows a stored time in the browser's zone", () => {
  expect(toInputValue("2026-12-12T16:00:00.000Z")).toBe("2026-12-13T00:00")
  expect(toInputValue(fromInputValue("2026-03-01T23:45"))).toBe("2026-03-01T23:45")
})

it("fills 00:00 when only a date is chosen", () => {
  expect(fromInputValue("2026-12-13")).toBe("2026-12-12T16:00:00.000Z")
})

it("keeps seconds when it is given them", () => {
  expect(fromInputValue("2026-12-13T08:30:15")).toBe("2026-12-13T00:30:15.000Z")
})

it("is empty for nothing and for what is not a date", () => {
  expect(fromInputValue("")).toBeNull()
  expect(fromInputValue("tomorrow")).toBeNull()
  expect(fromInputValue("2026-13-45T00:00")).toBeNull()
  expect(toInputValue(null)).toBe("")
  expect(toInputValue("not a date")).toBe("")
})

it("names the zone", () => {
  expect(zoneName()).toBe("Asia/Kuala_Lumpur")
})
