import { useEffect, useRef } from "react"
import { ApiFailure } from "../api/client.ts"
import type { Role } from "../api/content.ts"

export const headCell = "border-b border-solid border-line px-cell pb-1.5 text-left text-sm font-medium text-muted first:pl-0"
export const cell = "h-row border-b border-solid border-line-soft px-cell whitespace-nowrap first:pl-0"

export const roles: { value: Role; label: string }[] = [
  { value: "owner", label: "Owner" },
  { value: "editor", label: "Editor" },
]

/** What went wrong, in words for the screen: the server's own message, or one wording for any network failure. */
export const messageOf = (error: unknown) =>
  error instanceof ApiFailure ? error.message : "Could not reach the server. Check the connection, then try again."

/**
 * For a panel that opens and closes: give the returned ref to the button that opens it, and focus goes back there
 * when the panel closes, so a keyboard user is not left at the top of the page.
 */
export function useFocusBack<T extends HTMLElement>(open: boolean) {
  const trigger = useRef<T>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) trigger.current?.focus()
    wasOpen.current = open
  }, [open])
  return trigger
}
