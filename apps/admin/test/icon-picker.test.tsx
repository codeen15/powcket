import type { Icon } from "@phosphor-icons/react"
import type { EntityDef, SchemaDef } from "@powcket/schema"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../src/components/icons.ts", async (original) => ({
  ...(await original<typeof import("../src/components/icons.ts")>()),
  loadIconNames: vi.fn(),
  loadIcon: vi.fn(),
}))

const { loadIcon, loadIconNames } = await import("../src/components/icons.ts")
const { IconPicker } = await import("../src/builder/IconPicker.tsx")
const { TypeSettings } = await import("../src/builder/TypeSettings.tsx")

const names = [
  "acorn", "airplane", "alarm", "alien", "anchor", "apple-logo", "archive", "arrow-left", "arrow-right", "atom",
  "bell", "bookmark", "browsers", "cube", "gear-six", "heart", "moon", "star", "star-four", "sun",
]

const Glyph = ((props: Record<string, unknown>) => <svg data-testid="glyph" {...props} />) as unknown as Icon

beforeEach(() => {
  vi.mocked(loadIconNames).mockReset().mockResolvedValue(names)
  vi.mocked(loadIcon).mockReset().mockResolvedValue(Glyph)
})

const grid = () => screen.getByRole("group", { name: "Icons" })
const cells = () => within(grid()).getAllByRole("button")
const cellNames = () => cells().map((cell) => cell.getAttribute("aria-label"))

async function openPicker(props: Partial<Parameters<typeof IconPicker>[0]> = {}, { loaded = true } = {}) {
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(<IconPicker kind="collection" value={undefined} onChange={onChange} {...props} />)
  await user.click(screen.getByRole("button", { name: /^Icon/ }))
  if (loaded) await screen.findByRole("group", { name: "Icons" })
  return { user, onChange }
}

describe("IconPicker", () => {
  it("opens with the default first", async () => {
    render(<IconPicker kind="collection" value={undefined} onChange={() => {}} />)
    // The full set is only fetched once the picker opens
    expect(loadIconNames).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: /^Icon/ }))
    expect(await screen.findByRole("dialog", { name: "Choose an icon" })).toBeInTheDocument()
    await screen.findByRole("group", { name: "Icons" })
    expect(cellNames()).toEqual(["Default", ...names.map((name) => name.replaceAll("-", " "))])
    expect(cells()[0]).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("searchbox", { name: "Search icons" })).toHaveFocus()
  })

  it("search filters by name", async () => {
    const { user } = await openPicker()
    await user.type(screen.getByRole("searchbox", { name: "Search icons" }), "star")
    expect(cellNames()).toEqual(["star", "star four"])
    // Hyphens count as spaces
    await user.clear(screen.getByRole("searchbox"))
    await user.type(screen.getByRole("searchbox"), "arrow l")
    expect(cellNames()).toEqual(["arrow left"])
  })

  it("arrow keys move between icons and Enter chooses", async () => {
    const { user, onChange } = await openPicker()
    await user.keyboard("{ArrowDown}") // from the search field into the grid
    expect(cells()[0]).toHaveFocus()
    // One cell is in the tab order, so Tab leaves the grid after it
    expect(cells().filter((cell) => cell.tabIndex === 0)).toHaveLength(1)

    await user.keyboard("{ArrowRight}")
    expect(cells()[1]).toHaveFocus() // acorn
    await user.keyboard("{ArrowDown}")
    expect(cells()[9]).toHaveFocus() // a row of 8 further on
    expect(cells()[9]).toHaveAttribute("aria-label", "arrow right")
    await user.keyboard("{ArrowLeft}{ArrowUp}")
    expect(cells()[0]).toHaveFocus()
    expect(cells().filter((cell) => cell.tabIndex === 0)).toEqual([cells()[0]])
    // Nothing before the first
    await user.keyboard("{ArrowLeft}{ArrowUp}")
    expect(cells()[0]).toHaveFocus()

    await user.keyboard("{ArrowRight}{ArrowRight}{Enter}")
    expect(onChange).toHaveBeenCalledExactlyOnceWith("airplane")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    // Focus returns to the key that opened it
    expect(screen.getByRole("button", { name: /^Icon/ })).toHaveFocus()
  })

  it("chooses with Space and a click as well", async () => {
    const { user, onChange } = await openPicker()
    await user.keyboard("{ArrowDown}{ArrowRight}{ArrowRight}{ArrowRight} ")
    expect(onChange).toHaveBeenLastCalledWith("alarm")

    await user.click(screen.getByRole("button", { name: /^Icon/ }))
    await user.click(await screen.findByRole("button", { name: "bell" }))
    expect(onChange).toHaveBeenLastCalledWith("bell")
  })

  it("starts on the chosen icon, so Tab lands on it", async () => {
    await openPicker({ value: "bell" })
    const bell = screen.getByRole("button", { name: "bell" })
    expect(bell).toHaveAttribute("aria-pressed", "true")
    expect(cells().filter((cell) => cell.tabIndex === 0)).toEqual([bell])
  })

  it("choosing the default clears the icon", async () => {
    const { user, onChange } = await openPicker({ value: "bell", kind: "singleton" })
    await user.click(screen.getByRole("button", { name: "Default" }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it("no match says so", async () => {
    const { user, onChange } = await openPicker()
    await user.type(screen.getByRole("searchbox"), "zebra")
    expect(screen.getByText('No icons match "zebra".')).toBeInTheDocument()
    expect(screen.queryByRole("group", { name: "Icons" })).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("closes with Escape and changes nothing", async () => {
    const { user, onChange } = await openPicker()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(onChange).not.toHaveBeenCalled()
  })

  it("shows only the first of a long list and says to refine the search", async () => {
    vi.mocked(loadIconNames).mockResolvedValue(Array.from({ length: 300 }, (_, index) => `shape-${String(index).padStart(3, "0")}`))
    const { user } = await openPicker()
    expect(cells()).toHaveLength(201) // the default and 200 icons
    expect(screen.getByText("Showing the first 200 of 300. Refine your search to see more.")).toBeInTheDocument()
    await user.type(screen.getByRole("searchbox"), "shape-29")
    expect(cells()).toHaveLength(10)
    expect(screen.queryByText(/Showing the first/)).toBeNull()
  })

  it("says so when the icons can't be loaded, and tries again", async () => {
    vi.mocked(loadIconNames).mockRejectedValueOnce(new Error("offline"))
    const { user } = await openPicker({}, { loaded: false })
    expect(await screen.findByText("The icons couldn't be loaded.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("group", { name: "Icons" })).toBeInTheDocument()
  })
})

describe("the icon in the type's settings", () => {
  const schema = (icon?: string): SchemaDef => ({
    collections: { news: { id: "c_news", ...(icon ? { icon } : {}), fields: { title: { id: "f_title", type: "text" } } } },
  })

  function settings(icon: string | undefined) {
    const onChange = vi.fn()
    const current = schema(icon)
    render(
      <TypeSettings
        schema={current}
        typeRef={{ group: "collections", name: "news" }}
        type={current.collections!.news as EntityDef}
        saved
        following={false}
        issues={[]}
        onChange={onChange}
        onNameEdited={() => {}}
      />,
    )
    return onChange
  }

  it("sets the chosen icon on the type", async () => {
    const onChange = settings(undefined)
    await userEvent.click(screen.getByRole("button", { name: /^Icon/ }))
    await userEvent.click(await screen.findByRole("button", { name: "bell" }))
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange.mock.calls[0]![0].collections.news.icon).toBe("bell")
  })

  it("removes the key, rather than writing undefined, for the default", async () => {
    const onChange = settings("bell")
    await userEvent.click(screen.getByRole("button", { name: /^Icon/ }))
    await userEvent.click(await screen.findByRole("button", { name: "Default" }))
    const next = onChange.mock.calls[0]![0].collections.news
    expect(Object.keys(next)).toEqual(["id", "fields"])
  })
})

describe("loadIconNames", () => {
  // The full Phosphor set is some 3,000 files. That takes about 4 seconds, and has taken over 20 while the whole suite
  // ran and the files weren't in the disk cache yet, so this waits longer.
  it("lists each icon of the real set once, by kebab-case name", async () => {
    const real = await vi.importActual<typeof import("../src/components/icons.ts")>("../src/components/icons.ts")
    const all = await real.loadIconNames()
    expect(all.length).toBeGreaterThan(1000)
    expect(all).toEqual([...all].sort())
    expect(new Set(all).size).toBe(all.length)
    expect(all).toEqual(expect.arrayContaining(["flag-banner", "text-h-two", "gear-six", "cube"]))
    // Not the set's other exports, and not the older names that sit beside the new ones
    expect(all.filter((name) => !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name))).toEqual([])
    expect(all).not.toContain("")
    for (const name of ["flag-banner", "text-h-two", all[0]!, all.at(-1)!]) expect(await real.loadIcon(name)).not.toBeNull()
  }, 60_000)
})
