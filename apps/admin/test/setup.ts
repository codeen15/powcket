import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterEach, vi } from "vitest"

// jsdom has no scrolling, and the router scrolls after each navigation.
window.scrollTo = vi.fn()

// jsdom does no layout. The rich text editor (ProseMirror) asks where text is when it handles a click or scrolls to
// the cursor, so answer with nowhere in particular.
const noRect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }
Range.prototype.getClientRects = () => [] as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => noRect as DOMRect
Element.prototype.getClientRects = () => [] as unknown as DOMRectList
document.elementFromPoint = () => null

afterEach(() => {
  cleanup()
  localStorage.clear()
  delete document.documentElement.dataset.theme
})
