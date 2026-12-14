import { afterEach, expect, it, vi } from "vitest"
import { formatScheduled, localToIso } from "../src/releases/time.ts"

afterEach(() => vi.unstubAllEnvs())

it("reads a time in the browser's zone, with the offset of that day", () => {
  vi.stubEnv("TZ", "Europe/London")
  expect(localToIso("2026-03-28T09:00")).toBe("2026-03-28T09:00:00+00:00")
  expect(localToIso("2026-03-29T09:00")).toBe("2026-03-29T09:00:00+01:00") // the clocks went forward that night
  vi.stubEnv("TZ", "Asia/Kolkata")
  expect(localToIso("2026-03-29T09:00")).toBe("2026-03-29T09:00:00+05:30")
  vi.stubEnv("TZ", "America/New_York")
  expect(localToIso("2026-01-05T09:00")).toBe("2026-01-05T09:00:00-05:00")
})

it("is null for what isn't a time, or one that the clocks skip", () => {
  vi.stubEnv("TZ", "Europe/London")
  for (const local of ["", "soon", "2026-02-30T09:00", "2026-03-29T01:30"]) expect([local, localToIso(local)]).toEqual([local, null])
})

it("shows a time with its day and zone", () => {
  const now = new Date("2026-03-01T00:00:00Z")
  vi.stubEnv("TZ", "Asia/Kuala_Lumpur")
  expect(formatScheduled("2026-03-16T01:00:00.000Z", now, "en-GB")).toBe("Mon 16 Mar, 09:00 (GMT+8)")
  expect(formatScheduled("2027-03-16T01:00:00.000Z", now, "en-GB")).toBe("Tue 16 Mar 2027, 09:00 (GMT+8)")
  vi.stubEnv("TZ", "Europe/London")
  expect(formatScheduled("2026-06-16T08:00:00.000Z", now, "en-GB")).toBe("Tue 16 Jun, 09:00 (BST)")
})
