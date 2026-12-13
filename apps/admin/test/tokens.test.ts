import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Parses tokens.css itself, so the check needs no browser. Colours must be hex (#rgb or #rrggbb).
const css = readFileSync(join(import.meta.dirname, "../src/styles/tokens.css"), "utf8")

const COLOURS = [
  "body", "surface", "surface-2", "surface-3", "text", "muted", "line", "line-soft", "line-strong", "edge",
  "accent", "accent-edge", "accent-text", "accent-soft", "on-accent", "ok", "ok-soft", "warn", "warn-soft",
  "warn-text", "danger", "focus", "mark",
] as const

function themeBlock(theme: string): Record<string, string> {
  const match = new RegExp(`\\[data-theme="?${theme}"?\\]\\s*\\{([^}]*)\\}`).exec(css)
  if (!match) throw new Error(`tokens.css has no [data-theme="${theme}"] block`)
  const vars: Record<string, string> = {}
  for (const [, name, value] of match[1]!.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) vars[name!] = value!.trim()
  return vars
}

const tokens = { light: themeBlock("light"), dark: themeBlock("dark") }

function channels(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex)
  if (!m) throw new Error(`not a hex colour: ${hex}`)
  const digits = m[1]!.length === 3 ? [...m[1]!].map((d) => d + d).join("") : m[1]!
  const n = Number.parseInt(digits, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string | undefined, b: string | undefined): number {
  if (!a || !b) throw new Error("missing colour")
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

// Text pairs need 4.5:1. Focus rings, status indicators and control edges are non-text and need 3:1.
const PAIRS = [
  ["text", "surface"], ["text", "body"], ["text", "surface-2"], ["text", "surface-3"],
  ["muted", "surface"], ["muted", "surface-2"], ["muted", "surface-3"], ["muted", "body"],
  ["accent-text", "surface"], ["accent-text", "accent-soft"], ["on-accent", "accent"],
  ["warn-text", "warn-soft"], ["danger", "surface"], ["danger", "surface-2"],
  ["focus", "surface"], ["focus", "body"], ["ok", "surface"], ["warn", "surface"],
  ["line-strong", "surface"], ["line-strong", "surface-2"], ["line-strong", "body"],
  ["mark", "body"], ["mark", "surface"],
] as const
// line-strong is the boundary of controls (inputs, selects, checkboxes), so it needs 3:1 (WCAG 1.4.11).
const NON_TEXT = new Set(["focus", "ok", "warn", "line-strong", "mark"])

describe("tokens.css", () => {
  it.each(["light", "dark"] as const)("defines every colour as hex in %s", (theme) => {
    for (const name of COLOURS) expect(tokens[theme][name], `--${name}`).toMatch(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  })

  it.each(["light", "dark"] as const)("meets AA in %s", (theme) => {
    for (const [fg, bg] of PAIRS) {
      expect(contrast(tokens[theme][fg], tokens[theme][bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(NON_TEXT.has(fg) ? 3 : 4.5)
    }
  })

  it("defines radius, type and motion", () => {
    expect(css).toMatch(/--r-sm:\s*6px;/)
    expect(css).toMatch(/--r-md:\s*9px;/)
    expect(css).toMatch(/--fs:\s*13px;/)
    expect(css).toMatch(/--press:\s*80ms;/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*--press:\s*0ms;/)
  })
})
