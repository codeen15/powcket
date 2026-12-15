export type Limiter = {
  /** Counts a try and returns whether it is allowed. Call it before doing the work. */
  take(key: string, limit: number): boolean
  clear(key: string): void
}

export const LIMIT_WINDOW_MS = 15 * 60 * 1000

/**
 * Limits how often something happens within a window, which starts at the first try. Kept in memory, for at most
 * `maxKeys` keys. A running window is never dropped to make room, or someone could reset their own count by trying
 * many new keys: when every window is running, a try with a new key is refused until one ends.
 */
export function createLimiter(
  options: { windowMs?: number; maxKeys?: number; now?: () => number } = {},
): Limiter {
  const { windowMs = LIMIT_WINDOW_MS, maxKeys = 10_000, now = Date.now } = options
  const tries = new Map<string, { count: number; endsAt: number }>() // oldest window first
  /** Drops the windows that have ended. They are the oldest, so they are at the start. */
  const sweep = () => {
    for (const [key, { endsAt }] of tries) {
      if (endsAt > now()) return
      tries.delete(key)
    }
  }
  return {
    take(key, limit) {
      let entry = tries.get(key)
      if (!entry || entry.endsAt <= now()) {
        tries.delete(key)
        if (tries.size >= maxKeys) sweep()
        if (tries.size >= maxKeys) return false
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
