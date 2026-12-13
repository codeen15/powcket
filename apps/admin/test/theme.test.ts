import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { applyTheme, readTheme, saveTheme } from "../src/theme.ts"

it("follows the system until a choice is saved", () => {
  expect(readTheme()).toBe("system")
  applyTheme(readTheme(), true)
  expect(document.documentElement.dataset.theme).toBe("dark")
  applyTheme(readTheme(), false)
  expect(document.documentElement.dataset.theme).toBe("light")
})

it("keeps a saved choice", () => {
  saveTheme("light")
  applyTheme(readTheme(), true)
  expect(document.documentElement.dataset.theme).toBe("light")
  saveTheme("dark")
  applyTheme(readTheme(), false)
  expect(document.documentElement.dataset.theme).toBe("dark")
})

it("goes back to the system when system is saved", () => {
  saveTheme("dark")
  saveTheme("system")
  expect(readTheme()).toBe("system")
  applyTheme(readTheme(), false)
  expect(document.documentElement.dataset.theme).toBe("light")
})

it("ignores a saved value it does not know", () => {
  localStorage.setItem("powcket-theme", "purple")
  expect(readTheme()).toBe("system")
})

it("applies the saved choice from theme-init.js before the app loads", () => {
  const source = readFileSync(join(import.meta.dirname, "../public/theme-init.js"), "utf8")
  const run = (prefersDark: boolean) => {
    window.matchMedia = ((query: string) => ({ matches: prefersDark && query === "(prefers-color-scheme: dark)" })) as typeof window.matchMedia
    new Function(source)()
    return document.documentElement.dataset.theme
  }
  expect(run(true)).toBe("dark")
  expect(run(false)).toBe("light")
  saveTheme("dark")
  expect(run(false)).toBe("dark")
  saveTheme("light")
  expect(run(true)).toBe("light")
})
