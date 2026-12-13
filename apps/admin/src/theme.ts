export type ThemeChoice = "system" | "light" | "dark"

// public/theme-init.js reads the same key before first paint. Keep the two in step.
const KEY = "powcket-theme"

export function readTheme(): ThemeChoice {
  try {
    const saved = localStorage.getItem(KEY)
    return saved === "light" || saved === "dark" ? saved : "system"
  } catch {
    return "system"
  }
}

export function saveTheme(choice: ThemeChoice): void {
  try {
    if (choice === "system") localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    // Storage can be unavailable (private mode, blocked). The choice then lasts until reload.
  }
}

export function applyTheme(choice: ThemeChoice, prefersDark: boolean): void {
  const theme = choice === "system" ? (prefersDark ? "dark" : "light") : choice
  document.documentElement.dataset.theme = theme
}

export const darkQuery = "(prefers-color-scheme: dark)"

/** Applies the saved choice now and again whenever the system setting changes. Returns a function that stops listening. */
export function followTheme(): () => void {
  const media = window.matchMedia(darkQuery)
  const update = () => applyTheme(readTheme(), media.matches)
  update()
  media.addEventListener("change", update)
  return () => media.removeEventListener("change", update)
}
