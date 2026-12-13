import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { MediaItem } from "../src/api/files.ts"
import { schemaQuery } from "../src/api/queries.ts"
import type { BlockItem } from "../src/blocks/blocks.ts"
import { fieldInput, type FieldContext } from "../src/fields/registry.tsx"
import { pendingUploads } from "../src/media/uploads.ts"
import { mediaItem, mockFetch, type Handler } from "./fetch.ts"

const sendFile = vi.hoisted(() => vi.fn())
vi.mock("../src/api/files.ts", async (original) => ({ ...(await original<object>()), sendFile }))

type Sent = { file: File; done(item: MediaItem): void; fail(error: Error): void }
let sent: Sent[] = []
beforeEach(() => {
  sent = []
  sendFile.mockReset()
  sendFile.mockImplementation((file: File) => new Promise((resolve, reject) => sent.push({ file, done: resolve, fail: reject })))
})
afterEach(() => vi.unstubAllGlobals())

const context: FieldContext = { entry: {}, published: false, setFollowing: vi.fn(), following: new Set() }
const gone: Handler = { status: 404, error: { code: "not_found", message: "There is no file with this id" } }

/** An input that keeps its value the way the editor does. */
async function show(field: { name: string; def: any }, initial: unknown, files: MediaItem[] = [], more: Record<string, Handler> = {}) {
  mockFetch({
    "GET /api/files": { data: { files, total: files.length, maxUpload: 1e9 } },
    ...Object.fromEntries(files.map((file) => [`GET /api/files/${file.id}`, { data: { ...file, usage: [] } }])),
    ...more,
  })
  const onChange = vi.fn()
  const outside: { set(value: unknown): void } = { set: () => {} }
  const Input = fieldInput(field.def.type)
  function Host() {
    const [value, setValue] = useState(initial)
    outside.set = setValue
    const change = (next: unknown) => {
      onChange(next)
      setValue(next)
    }
    return <Input name={field.name} field={field.def} value={value} onChange={change} issues={[]} context={context} />
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(schemaQuery.queryKey, { collections: {}, blocks: { hero: { fields: { image: { type: "media" } } }, note: { fields: { text: { type: "text" } } } } } as never)
  const root = createRootRoute()
  const routeTree = root.addChildren([createRoute({ getParentRoute: () => root, path: "/", component: Host }), createRoute({ getParentRoute: () => root, path: "/media" })])
  const router = createRouter({ routeTree, history: createMemoryHistory() })
  await router.load()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  )
  return { onChange, outside, view, user: userEvent.setup() }
}
const cover = { name: "cover", def: { type: "media" } }
const group = () => screen.findByRole("group", { name: "Cover" })
const button = (name: string) => screen.findByRole("button", { name })
const file = (name = "new.jpg") => new File(["abc"], name, { type: "image/jpeg" })
const drop = (on: Element, dropped: File) => {
  const items = [{ getAsFile: () => dropped, webkitGetAsEntry: () => ({ isDirectory: false }) }]
  fireEvent.drop(on, { dataTransfer: { types: ["Files"], items } })
}
const made = mediaItem({ id: "new", name: "new.jpg", alt: "New" })
const canRead = { "GET /api/files/new": { data: { ...made, usage: [] } } }

test("an empty field offers Choose a file and Upload, and takes a dropped file", async () => {
  const { onChange, user } = await show(cover, null, [], canRead)
  expect(await button("Choose a file")).toBeEnabled()
  expect(await button("Upload")).toBeEnabled()
  await user.upload(screen.getByLabelText("Upload a file"), file())
  expect(screen.getByRole("progressbar", { name: "new.jpg" })).toBeInTheDocument()
  expect(onChange).not.toHaveBeenCalled() // only once the upload is done
  expect(pendingUploads()).toBe(1)
  await act(async () => sent[0]!.done(made))
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ id: "new" })
  expect(pendingUploads()).toBe(0)
  expect(await screen.findByText("new.jpg")).toBeVisible()

  drop(await button("Replace"), file("dropped.jpg"))
  expect(sent[1]!.file.name).toBe("dropped.jpg")
  expect(screen.getByText("new.jpg")).toBeVisible() // stays until the new one is there
  await user.click(await button("Cancel dropped.jpg"))
  expect(pendingUploads()).toBe(0)
})

test("a filled field shows preview, name and details, with Replace and Remove", async () => {
  const { onChange, user } = await show(cover, { id: "f1" }, [mediaItem({ thumbnailPath: "/files/f1/_thumb.webp", alt: "A bike" })])
  const field = within(await group())
  expect(await field.findByText("photo.jpg")).toBeVisible()
  expect(field.getByText("JPEG, 2.1 MB, 3000 × 2000")).toBeVisible()
  expect((await group()).querySelector("img")).toHaveAttribute("src", "/files/f1/_thumb.webp")
  expect(field.queryByText(/alt text/)).toBeNull()
  expect(await button("Replace")).toBeEnabled()
  await user.click(await button("Remove"))
  expect(onChange).toHaveBeenCalledExactlyOnceWith(null)
  expect(await button("Choose a file")).toHaveFocus()
})

test("a deleted file says so, with Replace and Remove", async () => {
  await show(cover, { id: "x" }, [], { "GET /api/files/x": gone })
  expect(await screen.findByText("This file was deleted.")).toBeVisible()
  expect(await button("Replace")).toBeEnabled()
  expect(await button("Remove")).toBeEnabled()
})

test("an image without alt text says so and links to the file in the library", async () => {
  await show(cover, { id: "f1" }, [mediaItem()])
  expect(await screen.findByText(/No alt text yet/)).toBeVisible()
  expect(screen.getByRole("link", { name: "Add it in Media" })).toHaveAttribute("href", "/media?file=f1")
})

test("a HEIC image warns, and other kinds of files need no alt text", async () => {
  const heic = mediaItem({ id: "h", name: "a.heic", type: "image/heic", alt: "x" })
  const { outside } = await show(cover, { id: "h" }, [heic, mediaItem({ id: "p", name: "a.pdf", type: "application/pdf", kind: "document" })])
  expect(await screen.findByText(/Most browsers can't show this image/)).toBeVisible()
  act(() => outside.set({ id: "p" }))
  expect(await screen.findByText("a.pdf")).toBeVisible()
  expect(screen.queryByText(/alt text/)).toBeNull()
})

test("the picker chooses with mouse and keyboard, closes, and returns focus to the field", async () => {
  const files = [mediaItem({ id: "a", name: "a.jpg" }), mediaItem({ id: "b", name: "b.jpg" })]
  const { onChange, user } = await show(cover, null, files)
  await user.click(await button("Choose a file"))
  const dialog = within(await screen.findByRole("dialog", { name: "Choose a file" }))
  await user.click(await dialog.findByRole("option", { name: "a.jpg" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(onChange).toHaveBeenLastCalledWith({ id: "a" })
  expect(await button("Replace")).toHaveFocus()

  await user.keyboard("{Enter}")
  const again = within(await screen.findByRole("dialog"))
  expect(again.getByRole("searchbox", { name: "Search names" })).toHaveFocus()
  const chosen = await again.findByRole("option", { name: "a.jpg" })
  expect(chosen).toHaveAttribute("aria-selected", "true")
  await user.tab()
  await user.tab()
  expect(chosen).toHaveFocus()
  await user.keyboard("{ArrowRight}{Enter}")
  expect(onChange).toHaveBeenLastCalledWith({ id: "b" })
  expect(await button("Replace")).toHaveFocus()

  await user.keyboard("{Enter}")
  await screen.findByRole("dialog")
  await user.keyboard("{Escape}")
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(await button("Replace")).toHaveFocus()
  expect(onChange).toHaveBeenCalledTimes(2)
})

test("a file uploaded in the picker is chosen straight away, and closing the picker cancels it", async () => {
  const { onChange, user } = await show(cover, null, [], canRead)
  await user.click(await button("Choose a file"))
  let dialog = within(await screen.findByRole("dialog"))
  await user.upload(dialog.getByLabelText("Upload a file"), file())
  expect(pendingUploads()).toBe(1)
  await user.click(dialog.getByRole("button", { name: "Cancel" }))
  expect(pendingUploads()).toBe(0)

  await user.click(await button("Choose a file"))
  dialog = within(await screen.findByRole("dialog"))
  drop(dialog.getByRole("heading", { name: "Choose a file" }), file())
  expect(sent).toHaveLength(2) // not also taken by the field behind it
  await act(async () => sent[1]!.done(made))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ id: "new" })
})

test("an upload that finishes after the field was filled another way doesn't replace it", async () => {
  const { onChange, outside, user } = await show(cover, null, [mediaItem({ id: "a", name: "a.jpg" })])
  await user.upload(await screen.findByLabelText("Upload a file"), file())
  act(() => outside.set({ id: "a" })) // such as a reload
  await act(async () => sent[0]!.done(made))
  expect(onChange).not.toHaveBeenCalled()

  drop(await button("Replace"), file())
  await user.click(await button("Remove")) // the last thing asked for wins
  expect(pendingUploads()).toBe(0)
  await act(async () => sent[1]!.done(made))
  expect(onChange).toHaveBeenCalledExactlyOnceWith(null)
})

test("a failed upload can be retried, and leaving the page forgets it", async () => {
  const { onChange, view, user } = await show(cover, null, [], canRead)
  await user.upload(await screen.findByLabelText("Upload a file"), file())
  await act(async () => sent[0]!.fail(new Error("Could not reach the server")))
  expect(await screen.findByText("Could not reach the server")).toBeVisible()
  await user.click(await button("Retry new.jpg"))
  await act(async () => sent[1]!.done(made))
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ id: "new" })

  drop(await button("Replace"), file("other.jpg"))
  expect(pendingUploads()).toBe(1)
  view.unmount()
  await waitFor(() => expect(pendingUploads()).toBe(0))
})

test("works inside a block, also after the block was moved during the upload", async () => {
  const blocks: BlockItem[] = [
    { id: "h", type: "hero" },
    { id: "n", type: "note", text: "x" },
  ]
  const { onChange, user } = await show({ name: "body", def: { type: "blocks", allow: ["hero", "note"] } }, blocks, [], canRead)
  await user.upload(await screen.findByLabelText("Upload a file"), file())
  await user.click(screen.getByRole("button", { name: "More actions for Hero" }))
  await user.click(screen.getByRole("menuitem", { name: "Move down" }))
  await act(async () => sent[0]!.done(made))
  expect(onChange).toHaveBeenLastCalledWith([
    { id: "n", type: "note", text: "x" },
    { id: "h", type: "hero", image: { id: "new" } },
  ])
})
