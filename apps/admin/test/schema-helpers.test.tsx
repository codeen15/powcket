import type { EntityDef } from "@powcket/schema"
import { render, screen, waitFor } from "@testing-library/react"
import { expect, it } from "vitest"
import { EntityIcon } from "../src/components/EntityIcon.tsx"
import { loadIcon } from "../src/components/icons.ts"
import { StatusLabel } from "../src/components/StatusLabel.tsx"
import { labelOf } from "../src/schema/label.ts"
import { statusOf } from "../src/schema/status.ts"
import { EntryTitle } from "../src/components/EntryTitle.tsx"
import { titleField, titleOf } from "../src/schema/title.ts"

const entity = (fields: EntityDef["fields"]): EntityDef => ({ fields })

it("picks the title field: required text, then any text, then slug, then nothing", () => {
  expect(
    titleField(entity({ slug: { type: "slug" }, subtitle: { type: "text" }, title: { type: "text", required: true } })),
  ).toBe("title")
  expect(titleField(entity({ slug: { type: "slug" }, subtitle: { type: "text" }, name: { type: "text" } }))).toBe("subtitle")
  expect(titleField(entity({ views: { type: "number" }, slug: { type: "slug" } }))).toBe("slug")
  expect(titleField(entity({ views: { type: "number", unique: true }, body: { type: "richtext" } }))).toBeNull()
  expect(titleField(entity({}))).toBeNull()
})

it("gives no title for empty, blank or missing text", () => {
  const posts = entity({ title: { type: "text", required: true } })
  expect(titleOf(posts, { title: "Hello" })).toBe("Hello")
  expect(titleOf(posts, { title: "  " })).toBeNull()
  expect(titleOf(posts, { title: "" })).toBeNull()
  expect(titleOf(posts, { title: null })).toBeNull()
  expect(titleOf(posts, {})).toBeNull()
  expect(titleOf(entity({ views: { type: "number" } }), { views: 3 })).toBeNull()
})

// Lists, breadcrumbs and pickers show an entry's name only through <EntryTitle>, so this is where "Untitled" is guaranteed.
it("shows Untitled for an entry without a title and the title otherwise", () => {
  const posts = entity({ title: { type: "text", required: true } })
  const { rerender } = render(<EntryTitle entity={posts} entry={{ title: "   " }} />)
  expect(screen.getByText("Untitled")).toBeInTheDocument()
  rerender(<EntryTitle entity={posts} entry={{}} />)
  expect(screen.getByText("Untitled")).toBeInTheDocument()
  rerender(<EntryTitle entity={entity({ views: { type: "number" } })} entry={{ views: 1 }} />)
  expect(screen.getByText("Untitled")).toBeInTheDocument()
  rerender(<EntryTitle entity={posts} entry={{ title: "Hello" }} />)
  expect(screen.getByText("Hello")).toBeInTheDocument()
  expect(screen.queryByText("Untitled")).toBeNull()
})

it("turns a field name into a label", () => {
  expect(labelOf("publishedAt")).toBe("Published at")
  expect(labelOf("seoTitle")).toBe("Seo title")
  expect(labelOf("posts")).toBe("Posts")
  expect(labelOf("site_settings")).toBe("Site settings")
})

it("reads the status from the versions", () => {
  expect(statusOf({ version: 1, publishedVersion: null })).toBe("draft")
  expect(statusOf({ version: 3, publishedVersion: 3 })).toBe("published")
  expect(statusOf({ version: 4, publishedVersion: 3 })).toBe("changed")
})

it("names the status in words, not only in colour", () => {
  const { rerender } = render(<StatusLabel status="draft" />)
  expect(screen.getByText("Draft")).toBeInTheDocument()
  rerender(<StatusLabel status="published" />)
  expect(screen.getByText("Published")).toBeInTheDocument()
  rerender(<StatusLabel status="changed" />)
  expect(screen.getByText("Changed")).toBeInTheDocument()
})

const iconOf = (container: HTMLElement) => container.querySelector("svg")?.getAttribute("data-icon")

it("falls back to the default icon of the kind", () => {
  expect(iconOf(render(<EntityIcon kind="collection" />).container)).toBe("browsers")
  expect(iconOf(render(<EntityIcon kind="singleton" name="no-such-icon-at-all" />).container)).toBe("gear-six")
  expect(iconOf(render(<EntityIcon kind="block" name="Not A Name" />).container)).toBe("cube")
})

it("uses a known icon at once and hides it from assistive technology", () => {
  const { container } = render(<EntityIcon kind="collection" name="newspaper" />)
  expect(iconOf(container)).toBe("newspaper")
  expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
})

// Loading the full Phosphor set can take over 10 seconds while the whole suite runs, so this waits longer.
it("keeps the default while a less common icon loads, then shows it", async () => {
  const { container } = render(<EntityIcon kind="collection" name="acorn" />)
  expect(iconOf(container)).toBe("browsers")
  await waitFor(() => expect(iconOf(container)).toBe("acorn"), { timeout: 19_000 })
}, 20_000)

it("keeps the default for a name that is not an icon", async () => {
  const { container } = render(<EntityIcon kind="singleton" name="zzz-not-an-icon" />)
  await expect(loadIcon("zzz-not-an-icon")).resolves.toBeNull()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(iconOf(container)).toBe("gear-six")
}, 15_000)
