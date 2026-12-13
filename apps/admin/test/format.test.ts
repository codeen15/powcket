import { expect, it } from "vitest"
import { formatUpdated } from "../src/format/updated.ts"

const now = new Date("2026-12-13T12:00:00Z")
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()

it("says how long ago for under a day", () => {
  expect(formatUpdated(ago(4 * 60_000), now, "en-GB")).toBe("4 min ago")
  expect(formatUpdated(ago(3 * 3_600_000), now, "en-GB")).toBe("3 hr ago")
  expect(formatUpdated(ago(10_000), now, "en-GB")).toBe("now")
})

it("treats a time in the future as now", () => {
  expect(formatUpdated(new Date(now.getTime() + 60_000).toISOString(), now, "en-GB")).toBe("now")
})

it("gives a short date from a day on, with the year only when it differs", () => {
  expect(formatUpdated("2026-12-10T08:00:00Z", now, "en-GB")).toBe("10 Dec")
  expect(formatUpdated("2025-12-10T08:00:00Z", now, "en-GB")).toBe("10 Dec 2025")
})
