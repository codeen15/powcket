import { expect, it } from "vitest"
import { nameFromLabel } from "../src/builder/names.ts"

it.each([
  ["Published at", "publishedAt"],
  ["123 Price", "price"],
  ["Café menu", "cafeMenu"],
  ["ID", "id"],
  ["  ", ""],
  ["", ""],
  ["日本語", ""],
  ["Title", "title"],
  ["Don't stop", "dontStop"],
  ["API key", "apiKey"],
  ["publishedAt", "publishedAt"],
  ["Price (EUR) - net", "priceEurNet"],
  ["123 price list", "priceList"],
])("derives %j as %j", (label, name) => {
  expect(nameFromLabel(label)).toBe(name)
})

it("cuts a long label to 30 characters", () => {
  const name = nameFromLabel("a".repeat(40))
  expect(name).toBe("a".repeat(30))
  expect(nameFromLabel("word ".repeat(20))).toHaveLength(30)
})
