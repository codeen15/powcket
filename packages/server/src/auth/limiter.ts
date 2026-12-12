export type Limiter = {
  /** Counts a try and returns whether it is allowed. Call it before doing the work. */
  take(key: string, limit: number): boolean
  clear(key: string): void
}

export const LIMIT_WINDOW_MS = 15 * 60 * 1000

/** Limits how often something happens within a window, which starts at the first try. Kept in memory. */
export function createLimiter(
  options: { windowMs?: number; maxKeys?: number; now?: () => number } = {},
): Limiter {
  const { windowMs = LIMIT_WINDOW_MS, maxKeys = 10_000, now = Date.now } = options
  const tries = new Map<string, { count: number; endsAt: number }>() // oldest window first
  return {
    take(key, limit) {
      let entry = tries.get(key)
      if (!entry || entry.endsAt <= now()) {
        tries.delete(key)
        if (tries.size >= maxKeys) tries.delete(tries.keys().next().value!)
        entry = { count: 0, endsAt: now() + windowMs }
        tries.set(key, entry)
      }
      if (entry.count >= limit) return false
      entry.count++
      return true
    },
    clear: (key) => void tries.delete(key),
  }
}
