const KEY = "powcket-preview"

/** Whether the preview was open when the person last looked at an entry that has one. */
export function readPreviewOpen(): boolean {
  try {
    return localStorage.getItem(KEY) === "open"
  } catch {
    return false
  }
}

export function savePreviewOpen(open: boolean): void {
  try {
    if (open) localStorage.setItem(KEY, "open")
    else localStorage.removeItem(KEY)
  } catch {
    // Storage can be unavailable (private mode, blocked). The choice then lasts until the entry is closed.
  }
}
