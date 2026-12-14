import { useMedia } from "./useMedia.ts"

/** Whether the person asks for less motion, kept up to date when they change it. */
export const useReducedMotion = (): boolean => useMedia("(prefers-reduced-motion: reduce)")
