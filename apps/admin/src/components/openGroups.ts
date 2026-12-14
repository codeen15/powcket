const KEY = "powcket-menu"

/** The names of the menu groups this person opened and left open, in this browser. */
export function readOpenGroups(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]")
    return Array.isArray(stored) ? stored.filter((label) => typeof label === "string") : []
  } catch {
    return []
  }
}

/** Keeps that a person opened or closed a group. Groups that `exists` refuses, such as renamed ones, are forgotten. */
export function saveOpenGroup(label: string, open: boolean, exists: (label: string) => boolean): void {
  const others = readOpenGroups().filter((each) => each !== label && exists(each))
  try {
    localStorage.setItem(KEY, JSON.stringify(open ? [...others, label] : others))
  } catch {
    // Storage can be unavailable (private mode, blocked). The choice then lasts until the admin is loaded again.
  }
}
