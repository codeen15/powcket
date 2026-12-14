const PARAMETER = "powcket-preview"

/**
 * The key that powcket's admin adds to a page's address, or undefined. Give it to `createClient` as `preview` to
 * read drafts with it. Don't cache a page that has one.
 */
export function previewKey(address: string | URL | URLSearchParams | null | undefined): string | undefined {
  if (typeof address === "string") {
    // A server often only has the path. Which website it is on doesn't matter here.
    if (!URL.canParse(address, "http://localhost")) return undefined
    address = new URL(address, "http://localhost")
  }
  const query = address instanceof URL ? address.searchParams : address
  return query?.get(PARAMETER) || undefined
}

/**
 * Keeps a page up to date while it is shown in powcket's admin. Call it in the browser, with the address of powcket.
 * After each save the page loads again with the newest key. With a callback, it gets that key instead, to fetch the
 * content again. Returns a function that stops it.
 */
export function onPreviewChange(powcketUrl: string, callback?: (key: string) => void): () => void {
  if (typeof window === "undefined" || window.parent === window) return () => {}
  const { origin } = new URL(powcketUrl)
  const listen = ({ data, origin: from, source }: MessageEvent) => {
    if (from !== origin || source !== window.parent) return
    if (data?.type !== "powcket:changed" || typeof data.key !== "string") return
    const address = new URL(window.location.href)
    address.searchParams.set(PARAMETER, data.key)
    window.history.replaceState(window.history.state, "", address.href)
    if (callback) callback(data.key)
    else window.location.reload() // keeps the place on the page
  }
  window.addEventListener("message", listen)
  window.parent.postMessage({ type: "powcket:ready", loaded: document.readyState === "complete" }, origin)
  return () => window.removeEventListener("message", listen)
}
