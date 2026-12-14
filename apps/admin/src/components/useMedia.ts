import { useSyncExternalStore } from "react"

/** Whether a media query matches, kept up to date. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia?.(query)
      media?.addEventListener("change", changed)
      return () => media?.removeEventListener("change", changed)
    },
    () => window.matchMedia?.(query).matches ?? false,
  )
}
