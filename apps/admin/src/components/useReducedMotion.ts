import { useSyncExternalStore } from "react"

const reducedMotion = "(prefers-reduced-motion: reduce)"

/** Whether the person asks for less motion, kept up to date when they change it. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia?.(reducedMotion)
      query?.addEventListener("change", changed)
      return () => query?.removeEventListener("change", changed)
    },
    () => window.matchMedia?.(reducedMotion).matches ?? false,
  )
}
