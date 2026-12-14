import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { MediaItem, Usage } from "../src/api/files.ts"
import { describeFile } from "../src/media/describe.ts"
import { createAppRouter } from "../src/router.ts"
import { mediaItem, mockFetch, owner, type Handler } from "./fetch.ts"

const sendFile = vi.hoisted(() => vi.fn())
vi.mock("../src/api/files.ts", async (original) => ({ ...(await original<object>()), sendFile }))

beforeEach(() => void sendFile.mockReset())
afterEach(() => vi.unstubAllGlobals())

const schema = { collections: { news: { fields: { title: { type: "text" }, cover: { type: "media" } } } }, singletons: { home: { fields: { hero: { type: "media" } } } } }

/** A library that answers like the server. Tests change `files` and `usage`. */
async function open(url: string, files: MediaItem[], more: Record<string, Handler> = {}, usage: Usage[] = []) {
  const library = { files, usage }
  const asked: Record<string, string>[] = []
  const one = (file: MediaItem): Record<string, Handler> => ({
    [`GET /api/files/${file.id}`]: () => {
      const found = library.files.find((f) => f.id === file.id)
      return found ? { data: { ...found, usage: library.usage } } : { status: 404, error: { code: "not_found", message: "There is no file with this id" } }
    },
  })
  const mock = mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": { data: schema },
    "GET /api/files": ({ url }) => {
      const params = Object.fromEntries(new URL(url, "http://x").searchParams)
      asked.push(params)
      const matching = library.files.filter((f) => (!params.kind || f.kind === params.kind) && f.name.includes(params.search ?? ""))
      const offset = Number(params.offset)
      return { data: { files: matching.slice(offset, offset + Number(params.limit)), total: matching.length, maxUpload: 1e9 } }
    },
    ...Object.assign({}, ...files.map(one)),
    ...more,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { library, asked, mock, router, user: userEvent.setup() }
}
const many = (count: number) => Array.from({ length: count }, (_, n) => mediaItem({ id: `f${n}`, name: `photo-${n}.jpg`, path: `/files/f${n}/x.jpg`, size: 1000 }))
const grid = () => screen.findByRole("listbox", { name: "Files" })
const names = async () => within(await grid()).getAllByRole("option").map((option) => option.textContent)
const details = () => screen.findByRole("complementary", { name: "File details" })

test("shows files with name and preview, the total, and loads more", async () => {
  const { asked, user } = await open("/admin/media", [mediaItem({ id: "p", name: "a.jpg", thumbnailPath: "/files/p/_thumb.webp" }), ...many(44)])
  expect(await names()).toHaveLength(40)
  const first = within(await grid()).getAllByRole("option")[0]!
  expect(first).toHaveTextContent("a.jpg")
  expect(first.querySelector("img")).toHaveAttribute("src", "/files/p/_thumb.webp")
  expect(screen.getByText("45 files")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Load more" }))
  await waitFor(async () => expect(await names()).toHaveLength(45))
  expect(asked.at(-1)).toMatchObject({ limit: "40", offset: "40" })
  expect(screen.queryByRole("button", { name: "Load more" })).toBeNull()
})

test("search and kind go in the address, and a file in the address opens its details", async () => {
  const files = [mediaItem({ id: "a", name: "team 2026.jpg" }), mediaItem({ id: "b", name: "2026.pdf", type: "application/pdf", kind: "document" })]
  const { router, user } = await open("/admin/media?file=b", files)
  expect(within(await details()).getByRole("heading", { name: "2026.pdf" })).toBeVisible()
  await user.type(await screen.findByRole("searchbox", { name: "Search names" }), "2026")
  await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "Documents")
  await waitFor(() => expect(router.state.location.search).toEqual({ search: "2026", kind: "document", file: "b" }))
  await waitFor(async () => expect(await names()).toEqual(["2026.pdf"]))
  await user.click(within(await details()).getByRole("button", { name: "Close" }))
  await waitFor(() => expect(router.state.location.search).toEqual({ search: "2026", kind: "document" }))
  expect(screen.queryByRole("complementary", { name: "File details" })).toBeNull()
})

test("a search that looks like a number, and nonsense in the address, work", async () => {
  const { asked } = await open("/admin/media?search=2026&kind=nope", [mediaItem({ name: "2026.jpg" })])
  expect(await names()).toEqual(["2026.jpg"])
  expect(asked[0]).toEqual({ search: "2026", limit: "40", offset: "0" })
})

test("uploads from the button and by drop appear first in the grid", async () => {
  const { library, user } = await open("/admin/media", many(1))
  await grid()
  sendFile.mockImplementation(async (file: File) => {
    const item = mediaItem({ id: file.name, name: file.name })
    library.files = [item, ...library.files]
    return item
  })
  await user.upload(screen.getByLabelText("Upload files"), [new File(["a"], "one.txt"), new File(["b"], "two.txt")])
  await waitFor(async () => expect(await names()).toEqual(["two.txt", "one.txt", "photo-0.jpg"]))
  const dropped = new File(["c"], "three.txt")
  const items = [{ getAsFile: () => dropped, webkitGetAsEntry: () => ({ isDirectory: false }) }]
  fireEvent.drop(screen.getByRole("heading", { name: /Media/ }), { dataTransfer: { types: ["Files"], items } })
  await waitFor(async () => expect((await names())[0]).toBe("three.txt"))
  expect(screen.getByText("4 files")).toBeVisible()
})

test("closing the tab during an upload warns first", async () => {
  const closing = () => {
    const event = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  const { user } = await open("/admin/media", [])
  let finish = (_item: MediaItem) => {}
  sendFile.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
  await user.upload(await screen.findByLabelText("Upload files"), new File(["a"], "one.txt"))
  expect(closing()).toBe(true)
  await act(async () => finish(mediaItem()))
  expect(closing()).toBe(false)
})

test("arrow keys, Home and End move in the grid, and Enter selects", async () => {
  const { router, user } = await open("/admin/media", many(5))
  const options = within(await grid()).getAllByRole("option")
  // Two rows: three files, then two.
  options.forEach((option, n) => {
    Object.defineProperty(option, "offsetTop", { value: n < 3 ? 0 : 100 })
    Object.defineProperty(option, "offsetLeft", { value: (n % 3) * 100 })
  })
  expect(options.map((option) => option.tabIndex)).toEqual([0, -1, -1, -1, -1])
  act(() => options[0]!.focus())
  const press = async (key: string, at: number) => {
    await user.keyboard(`{${key}}`)
    expect([key, options.indexOf(document.activeElement as HTMLElement)]).toEqual([key, at])
  }
  await press("ArrowRight", 1)
  await press("ArrowDown", 4)
  await press("ArrowUp", 1)
  await press("ArrowRight", 2)
  await press("ArrowDown", 4) // the row below is shorter
  await press("ArrowRight", 4)
  await press("Home", 0)
  await press("ArrowLeft", 0)
  await press("End", 4)
  await user.keyboard("{Enter}")
  await waitFor(() => expect(router.state.location.search).toEqual({ file: "f4" }))
  expect(options[4]).toHaveAttribute("aria-selected", "true")
  expect(options[4]).toHaveFocus()
})

test("alt text saves on leaving the field, says Saved, and keeps the text if saving fails", async () => {
  const answers: Handler[] = [{ status: 503, error: { code: "x", message: "The database is busy" } }, { data: mediaItem({ alt: "A bike" }) }]
  const bodies: unknown[] = []
  const patch: Handler = (request) => {
    bodies.push(request.body)
    return answers.shift() as object
  }
  const { user } = await open("/admin/media?file=f1", [mediaItem()], { "PATCH /api/files/f1": patch })
  const panel = within(await details())
  const alt = await panel.findByRole("textbox", { name: "Alt text" })
  await user.click(alt)
  await user.tab()
  expect(bodies).toEqual([]) // nothing changed
  await user.type(alt, "A bike")
  await user.tab()
  expect(await panel.findByText("The database is busy")).toBeVisible()
  expect(alt).toHaveValue("A bike")
  await user.click(alt)
  await user.tab()
  expect(await panel.findByText("Saved")).toBeVisible()
  expect(panel.queryByText("The database is busy")).toBeNull()
  expect(bodies).toEqual([{ alt: "A bike" }, { alt: "A bike" }])
})

test("alt text a colleague changed is shown, and passing through the field doesn't undo it", async () => {
  const bodies: unknown[] = []
  const { library, router, user } = await open("/admin/media?file=f1", [mediaItem({ alt: "Old" })], {
    "PATCH /api/files/f1": ({ body }) => {
      bodies.push(body)
      return { data: mediaItem(body) }
    },
  })
  expect(await within(await details()).findByRole("textbox", { name: "Alt text" })).toHaveValue("Old")
  await act(() => router.navigate({ to: "/media", search: {} }))
  library.files = [mediaItem({ alt: "Better" })]
  await act(() => router.navigate({ to: "/media", search: { file: "f1" } }))
  const alt = await within(await details()).findByRole("textbox", { name: "Alt text" })
  await waitFor(() => expect(alt).toHaveValue("Better"))
  await user.click(alt)
  await user.tab()
  expect(bodies).toEqual([])
})

test("alt text is saved when the page is left without leaving the field", async () => {
  const bodies: unknown[] = []
  const { router, user } = await open("/admin/media?file=f1", [mediaItem()], {
    "PATCH /api/files/f1": ({ body }) => {
      bodies.push(body)
      return { data: mediaItem(body) }
    },
  })
  await user.type(await within(await details()).findByRole("textbox", { name: "Alt text" }), "A bike")
  await act(() => router.navigate({ to: "/media", search: {} })) // as Back does
  await waitFor(() => expect(bodies).toEqual([{ alt: "A bike" }]))
})

test("Copy link copies the url, and says so", async () => {
  const url = "https://assets.example.com/files/f1/photo.jpg"
  const { user } = await open("/admin/media?file=f1", [mediaItem({ url })])
  const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("not allowed"))
  const panel = within(await details())
  await user.click(await panel.findByRole("button", { name: "Copy link" }))
  expect(await panel.findByText(url)).toBeVisible() // to copy by hand
  await user.click(panel.getByRole("button", { name: "Copy link" }))
  expect(await panel.findByText("Copied")).toBeVisible()
  expect(write).toHaveBeenLastCalledWith(url)
})

test("deleting an unused file asks first", async () => {
  const remove = vi.fn(() => {
    library.files = []
    return { data: null }
  })
  const { library, router, user } = await open("/admin/media?file=f1", [mediaItem()], { "DELETE /api/files/f1": remove })
  await user.click(await within(await details()).findByRole("button", { name: "Delete file" }))
  const dialog = within(await screen.findByRole("dialog", { name: "Delete photo.jpg?" }))
  expect(remove).not.toHaveBeenCalled()
  await user.click(dialog.getByRole("button", { name: "Delete file" }))
  await waitFor(() => expect(router.state.location.search).toEqual({}))
  expect(remove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: "/api/files/f1" }))
  expect(await screen.findByText("No files yet")).toBeVisible()
  expect(screen.getByRole("heading", { name: /Media/ })).toHaveFocus()
})

const usedBy: Usage[] = [
  { entity: "news", kind: "collection", id: "n1", title: "Spring hours", published: true },
  { entity: "home", kind: "singleton", id: "s1", title: null, published: false },
]

test("deleting a used file lists the entries with links, and says entries will be left without it", async () => {
  const remove = vi.fn(() => ({ data: null }))
  const { user } = await open("/admin/media?file=f1", [mediaItem()], { "DELETE /api/files/f1": remove }, usedBy)
  const panel = within(await details())
  expect(await panel.findByText("Used in 2 entries")).toBeVisible()
  expect(panel.getByRole("link", { name: "News: Spring hours" })).toHaveAttribute("href", "/admin/c/news/n1")
  await user.click(panel.getByRole("button", { name: "Delete file" }))
  const dialog = within(await screen.findByRole("dialog"))
  expect(dialog.getByText("2 entries use this file. They will be left without it, also on your website. Visitors may still see saved copies for a while.")).toBeVisible()
  expect(dialog.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["News: Spring hours", "/admin/c/news/n1"],
    ["Home", "/admin/s/home"],
  ])
  await user.click(dialog.getByRole("button", { name: "Delete file" }))
  await waitFor(() => expect(remove).toHaveBeenCalledWith(expect.objectContaining({ url: "/api/files/f1?force=true" })))
})

test("a file that gets used while the dialog is open is asked about again", async () => {
  const refused = { status: 409, error: { code: "in_use", message: "Used", usage: usedBy.slice(0, 1) } }
  const { user } = await open("/admin/media?file=f1", [mediaItem()], { "DELETE /api/files/f1": ({ url }) => (url.endsWith("force=true") ? { data: null } : refused) })
  await user.click(await within(await details()).findByRole("button", { name: "Delete file" }))
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete file" }))
  const again = await screen.findByText(/^1 entry uses this file\. It will be left without it/)
  expect(again).toBeVisible()
  expect(within(screen.getByRole("dialog")).getByRole("link", { name: "News: Spring hours" })).toBeVisible()
})

test("a HEIC image shows that browsers can't show it, and no picture", async () => {
  await open("/admin/media?file=f1", [mediaItem({ name: "IMG_1.heic", type: "image/heic", size: 5000 })])
  const panel = await details()
  expect(await within(panel).findByText("Most browsers can't show this image. Convert it to JPEG first.")).toBeVisible()
  expect(panel.querySelector("img")).toBeNull()
  expect((await grid()).querySelector("img")).toBeNull()
})

test("a large image without a preview shows an icon, and so does one that doesn't load", async () => {
  await open("/admin/media", [mediaItem({ id: "big", size: 1024 * 1024 }), mediaItem({ id: "small", size: 1024 * 1024 - 1, path: "/files/small/x.jpg" })])
  const [big, small] = within(await grid()).getAllByRole("option")
  expect(big!.querySelector("img")).toBeNull()
  expect(big!.querySelector("svg")).not.toBeNull()
  fireEvent.error(small!.querySelector("img")!)
  expect(small!.querySelector("img")).toBeNull()
  expect(small!.querySelector("svg")).not.toBeNull()
})

test("an empty library, and a search without results, say different things", async () => {
  const { user } = await open("/admin/media", [])
  expect(await screen.findByText("No files yet")).toBeVisible()
  await user.type(screen.getByRole("searchbox", { name: "Search names" }), "x")
  expect(await screen.findByText("No files match")).toBeVisible()
  expect(screen.queryByText("No files yet")).toBeNull()
  await user.click(screen.getByRole("button", { name: "Clear filters" }))
  expect(await screen.findByText("No files yet")).toBeVisible()
  expect(screen.getByRole("searchbox", { name: "Search names" })).toHaveValue("")
})

test("a library that can't be loaded, and a file that doesn't exist, say so", async () => {
  const down = { status: 500, error: { code: "internal", message: "Something broke" } }
  await open("/admin/media?file=gone", [], { "GET /api/files": down, "GET /api/files/gone": { status: 404, error: { code: "not_found", message: "x" } } })
  expect(await screen.findByText("Something broke")).toBeVisible()
  expect(await within(await details()).findByText("This file was deleted.")).toBeVisible()
})

test.each<[Partial<MediaItem>, string]>([
  [{}, "JPEG, 2.1 MB, 3000 × 2000"],
  [{ type: "application/pdf", size: 1024 * 1024, width: null, height: null }, "PDF, 1 MB"],
  [{ type: "image/svg+xml", size: 2048, width: null, height: null }, "SVG, 2 KB"],
  [{ type: "application/octet-stream", name: "data.Sqlite", size: 1, width: null, height: null }, "SQLITE, 1 byte"],
  [{ type: "application/octet-stream", name: "Makefile", size: 900, width: null, height: null }, "File, 900 bytes"],
])("describes %j as %s", (change, text) => expect(describeFile(mediaItem(change))).toBe(text))
