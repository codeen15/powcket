/** What the open editor does before the person logs out. Resolves to false when the person chose to stay. */
type Check = () => Promise<boolean>

let current: Check | null = null

/** The open editor sets this, so logging out first sends what is waiting while the session still works. */
export function onBeforeLogout(check: Check): () => void {
  current = check
  return () => {
    if (current === check) current = null
  }
}

/** Lets an open editor save first. Resolves to true when logging out may go ahead. */
export function beforeLogout(): Promise<boolean> {
  return current ? current() : Promise.resolve(true)
}
