import { expect, it, vi } from "vitest"
import { loadIcon } from "../src/components/icons.ts"

// The full set's chunk fails to load the first time, as during an outage, and loads after that.
const set = vi.hoisted(() => ({ fetches: 0 }))
vi.mock("@phosphor-icons/react", () => {
  set.fetches++
  if (set.fetches === 1) throw new TypeError("Failed to fetch dynamically imported module")
  return { BellIcon: () => null }
})

it("a name whose lookup failed is looked up again", async () => {
  await expect(loadIcon("bell")).rejects.toThrow()
  await expect(loadIcon("bell")).resolves.toBeTypeOf("function")
  expect(set.fetches).toBe(2)
})
