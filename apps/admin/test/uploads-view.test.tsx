import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, test, vi } from "vitest"
import type { MediaItem } from "../src/api/files.ts"
import { DropArea } from "../src/media/DropArea.tsx"
import { Uploads } from "../src/media/Uploads.tsx"
import { createUploadQueue } from "../src/media/uploads.ts"
import { mediaItem } from "./fetch.ts"

const file = (name: string) => new File(["abc"], name)

test("the list names each file and its progress, and announces only when one finishes or fails", async () => {
  const user = userEvent.setup()
  const sent: { progress(share: number): void; done(): void; fail(error: Error): void }[] = []
  const queue = createUploadQueue(
    (_file, { onProgress }) => new Promise<MediaItem>((resolve, reject) => sent.push({ progress: onProgress, done: () => resolve(mediaItem()), fail: reject })),
    async () => null,
  )
  render(<Uploads queue={queue} />)
  const status = screen.getByRole("status")
  act(() => void queue.add(["a.png", "b.png", "c.png"].map(file)))
  act(() => sent[0]!.progress(0.4))
  expect(screen.getByRole("progressbar", { name: "a.png" })).toHaveAttribute("aria-valuenow", "40")
  expect(status).toBeEmptyDOMElement()

  await act(async () => sent[0]!.done())
  expect(status).toHaveTextContent("a.png is uploaded.")
  expect(screen.queryByRole("progressbar", { name: "a.png" })).not.toBeInTheDocument()

  await act(async () => sent[1]!.fail(new Error("The file is empty")))
  expect(status).toHaveTextContent("b.png could not be uploaded.")
  const failed = screen.getByText("b.png").closest("li")!
  expect(within(failed).getByText("The file is empty")).toBeVisible()
  await user.click(within(failed).getByRole("button", { name: "Retry b.png" }))
  expect(sent).toHaveLength(4)

  await user.click(screen.getByRole("button", { name: "Cancel c.png" }))
  expect(screen.queryByText("c.png")).not.toBeInTheDocument()
  expect(status).not.toHaveTextContent("c.png")
})

/** Files as the browser hands them over. `folders` are the names that are folders. */
const dragged = (files: File[], folders: string[] = []) => ({
  dataTransfer: {
    types: ["Files"],
    files,
    items: files.map((f) => ({ kind: "file", getAsFile: () => f, webkitGetAsEntry: () => ({ isDirectory: folders.includes(f.name) }) })),
  },
})

test("dropping text or a folder does nothing, and dropping files passes them on", () => {
  const onFiles = vi.fn()
  render(
    <DropArea onFiles={onFiles} label="Drop files to upload">
      <p>Inside</p>
    </DropArea>,
  )
  const inside = screen.getByText("Inside")
  const text = { dataTransfer: { types: ["text/plain"], files: [], items: [] } }
  fireEvent.dragEnter(inside, text)
  expect(screen.queryByText("Drop files to upload")).not.toBeInTheDocument()
  const textDrop = createEvent.drop(inside, text)
  fireEvent(inside, textDrop)
  expect(textDrop.defaultPrevented).toBe(false) // text can still be dropped in an input

  fireEvent.dragEnter(inside, dragged([]))
  expect(screen.getByText("Drop files to upload")).toBeVisible()
  fireEvent.dragLeave(inside, { ...dragged([]), relatedTarget: document.body })
  expect(screen.queryByText("Drop files to upload")).not.toBeInTheDocument()

  fireEvent.dragEnter(inside, dragged([]))
  fireEvent.drop(inside, dragged([file("folder")], ["folder"]))
  expect(onFiles).not.toHaveBeenCalled()
  expect(screen.queryByText("Drop files to upload")).not.toBeInTheDocument()

  const [a, b] = [file("a"), file("b")]
  fireEvent.drop(inside, dragged([a, file("folder"), b], ["folder"]))
  expect(onFiles).toHaveBeenCalledExactlyOnceWith([a, b])
})

test("a file dropped next to the area doesn't replace the page", () => {
  render(
    <>
      <p>Outside</p>
      <DropArea onFiles={vi.fn()} label="Drop">
        <p>Inside</p>
      </DropArea>
    </>,
  )
  const outside = screen.getByText("Outside")
  const drop = createEvent.drop(outside, dragged([file("a")]))
  fireEvent(outside, drop)
  expect(drop.defaultPrevented).toBe(true)
})

test("a drop in an area inside another counts once", () => {
  const [outer, inner] = [vi.fn(), vi.fn()]
  render(
    <DropArea onFiles={outer} label="Outer">
      <DropArea onFiles={inner} label="Inner">
        <p>Inside</p>
      </DropArea>
    </DropArea>,
  )
  fireEvent.drop(screen.getByText("Inside"), dragged([file("a")]))
  expect(inner).toHaveBeenCalledTimes(1)
  expect(outer).not.toHaveBeenCalled()
})
