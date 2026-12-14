import "@testing-library/jest-dom/vitest"
import { cleanup, configure } from "@testing-library/react"
import { afterEach, vi } from "vitest"

// The default is 1 second. Screens load some parts, such as the rich text editor, when they are first shown, and that
// can take longer while the whole suite keeps the processor busy.
configure({ asyncUtilTimeout: 5_000 })

// jsdom has no scrolling, and the router scrolls after each navigation.
window.scrollTo = vi.fn()

// jsdom does no layout. The rich text editor (ProseMirror) asks where text is when it handles a click or scrolls to
// the cursor, so answer with nowhere in particular.
const noRect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }
Range.prototype.getClientRects = () => [] as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => noRect as DOMRect
Element.prototype.getClientRects = () => [] as unknown as DOMRectList
document.elementFromPoint = () => null

// jsdom has no modal dialogs. This is enough for the picker: open, close, and the close event.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.setAttribute("open", "")
}
HTMLDialogElement.prototype.close = function close() {
  if (!this.hasAttribute("open")) return
  this.removeAttribute("open")
  this.dispatchEvent(new Event("close"))
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  delete document.documentElement.dataset.theme
})
