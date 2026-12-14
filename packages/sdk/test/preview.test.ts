import { afterEach, expect, test, vi } from "vitest"
import { onPreviewChange, previewKey } from "../src/preview.ts"

afterEach(() => vi.unstubAllGlobals())

test("finds the key in an address", () => {
  for (const address of [
    "https://x.example/a?powcket-preview=k",
    "/a?b=1&powcket-preview=k#c",
    new URL("https://x.example/a?powcket-preview=k"),
    new URLSearchParams("powcket-preview=k"),
  ])
    expect(previewKey(address)).toBe("k")
  for (const address of ["https://x.example/a", "/a?powcket-preview=", "/a#powcket-preview=k", "http://[", "", null, undefined]) expect(previewKey(address)).toBeUndefined()
})

const CMS = "https://cms.example.com"
/** A page in a frame of the admin. */
function page(address = "https://www.example.com/a?x=1&powcket-preview=old#b", readyState = "interactive") {
  const window = new EventTarget() as any
  const parent = { postMessage: vi.fn() }
  const location = { href: address, reload: vi.fn() }
  const history = { state: { mine: 1 }, replaceState: vi.fn() }
  Object.assign(window, { parent, location, history })
  vi.stubGlobal("window", window)
  vi.stubGlobal("document", { readyState })
  const receive = (data: unknown, { origin = CMS, source = parent }: { origin?: string; source?: unknown } = {}) =>
    window.dispatchEvent(Object.assign(new Event("message"), { data, origin, source }))
  return { window, parent, location, history, receive }
}
const changed = { type: "powcket:changed", key: "new" }

test("tells the admin it listens, and loads again with the newest key", () => {
  const { parent, location, history, receive } = page()
  onPreviewChange(`${CMS}/`)
  expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "powcket:ready", loaded: false }, CMS)
  expect(location.reload).not.toHaveBeenCalled()
  receive(changed)
  expect(history.replaceState).toHaveBeenCalledExactlyOnceWith({ mine: 1 }, "", "https://www.example.com/a?x=1&powcket-preview=new#b")
  expect(location.reload).toHaveBeenCalledOnce()
})

test("says whether the page had already loaded, so the admin can tell pages apart", () => {
  const { parent } = page(undefined, "complete")
  onPreviewChange(CMS)
  expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "powcket:ready", loaded: true }, CMS)
})

test("a callback gets the key instead", () => {
  const { location, history, receive } = page()
  const callback = vi.fn()
  onPreviewChange(CMS, callback)
  receive(changed)
  expect(callback).toHaveBeenCalledExactlyOnceWith("new")
  expect(history.replaceState).toHaveBeenCalledOnce() // so that reloading by hand works later too
  expect(location.reload).not.toHaveBeenCalled()
})

test("other messages are ignored, and so is everything after stopping", () => {
  const { parent, receive } = page()
  const callback = vi.fn()
  const stop = onPreviewChange(CMS, callback)
  receive(changed, { origin: "https://evil.example" })
  receive(changed, { source: {} })
  for (const data of [null, "powcket:changed", { type: "other", key: "new" }, { type: "powcket:changed" }, { type: "powcket:changed", key: 5 }]) receive(data)
  expect(callback).not.toHaveBeenCalled()
  stop()
  receive(changed)
  expect(callback).not.toHaveBeenCalled()
  expect(parent.postMessage).toHaveBeenCalledOnce()
})

test("a page that isn't in a frame has nothing to listen to", () => {
  const { window, receive } = page()
  window.parent = window
  window.postMessage = vi.fn()
  const callback = vi.fn()
  onPreviewChange(CMS, callback)()
  receive(changed, { source: window })
  expect(window.postMessage).not.toHaveBeenCalled()
  expect(callback).not.toHaveBeenCalled()
})

test("does nothing where there is no window", () => {
  expect(() => onPreviewChange(CMS)()).not.toThrow()
})
