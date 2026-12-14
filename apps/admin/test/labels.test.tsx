import type { SchemaDef } from "@powcket/schema"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import { issuesByField } from "../src/editor/useEntryEditor.ts"
import { PreviewProblem } from "../src/preview/PreviewProblem.tsx"
import { issueWords } from "../src/releases/words.tsx"
import { createAppRouter } from "../src/router.ts"
import { labelOf } from "../src/schema/label.ts"
import { mediaItem, mockFetch, owner, type Handler } from "./fetch.ts"
import { release, releaseItem } from "./release-data.ts"

afterEach(() => vi.unstubAllGlobals())

// Every label differs from its name in words, so a place that shows the name in code can't pass by accident
const schema = {
  collections: {
    posts: {
      label: "All insights",
      fields: {
        title: { type: "text", label: "Headline", required: true },
        slug: { type: "slug", label: "Address", from: "title" },
        kind: { type: "select", label: "Sort of piece", options: ["News", "Paper"] },
        on: { type: "date", label: "Day it came out" },
        author: { type: "relation", label: "Written by", to: "people" },
        sections: { type: "blocks", label: "Page content", allow: ["hero"] },
      },
    },
    people: { label: "Our team", fields: { name: { type: "text", label: "Full name" } } },
  },
  singletons: { site: { label: "Whole site", fields: { name: { type: "text", label: "Site title" } } } },
  blocks: { hero: { label: "Big banner", fields: { text: { type: "text", label: "Banner line" } } } },
} satisfies SchemaDef

const row = {
  version: 1,
  publishedVersion: null,
  updatedBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  publishedAt: null,
}
const post = { ...row, id: "a", title: "Spring", slug: "spring", kind: "News", on: null, author: null, sections: [{ id: "x1", type: "hero", text: "Hi" }] }

async function open(url: string, handlers: Record<string, Handler> = {}) {
  mockFetch({
    "GET /api/auth": { data: { needsSetup: false, user: owner } },
    "GET /api/schema": { data: schema },
    "POST /api/content/posts/query": { data: [post] },
    "POST /api/content/posts/query/count": { data: 1 },
    "POST /api/content/people/query": { data: [{ ...row, id: "p", name: "Ada" }] },
    "POST /api/content/site/query": { data: [{ ...row, id: "site", name: "Powcket" }] },
    "GET /api/content/posts/a": { data: post },
    "GET /api/singletons/site": { data: { ...row, id: "site", name: "Powcket" } },
    ...handlers,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }))
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await router.load()
  return { user: userEvent.setup(), main: within(await screen.findByRole("main")) }
}

it("falls back to the name in words", () => {
  expect(labelOf("publishedAt")).toBe("Published at")
  expect(labelOf("publishedAt", {})).toBe("Published at")
  expect(labelOf("publishedAt", undefined)).toBe("Published at")
  expect(labelOf("publishedAt", { label: "Day it came out" })).toBe("Day it came out")
})

it("shows labels in the left menu and in a list", async () => {
  const { main } = await open("/admin/c/posts")
  const nav = within(screen.getByRole("navigation", { name: "Main" }))
  expect(nav.getAllByRole("link").slice(0, 3).map((link) => link.textContent)).toEqual(["All insights", "Our team", "Whole site"])
  expect(await main.findByText("Spring")).toBeInTheDocument()
  expect(main.getByRole("heading", { name: /All insights/ })).toBeInTheDocument()
  expect(main.getByRole("combobox", { name: "Sort of piece" })).toBeInTheDocument()
  const headers = main.getAllByRole("columnheader").map((header) => header.textContent)
  expect(headers).toContain("Sort of piece")
  for (const name of ["Kind", "On"]) expect(headers).not.toContain(name)
})

it("shows labels in the editor, its blocks and its pickers", async () => {
  const { user, main } = await open("/admin/c/posts/a")
  expect(await main.findByRole("textbox", { name: "Headline" })).toHaveValue("Spring")
  expect(main.getByRole("link", { name: /All insights/ })).toBeInTheDocument()
  expect(main.getByRole("textbox", { name: "Address" })).toBeInTheDocument()
  expect(main.getByText("Follows Headline")).toBeInTheDocument()
  expect(main.getByRole("combobox", { name: "Sort of piece" })).toBeInTheDocument()
  expect(main.getByText("Day it came out")).toBeInTheDocument()

  // The block editor loads on first use and takes the place of what says so
  expect(await main.findByRole("textbox", { name: "Banner line" })).toHaveValue("Hi")
  const blocks = within(main.getByRole("group", { name: "Page content" }))
  expect(blocks.getByRole("button", { name: "Move Big banner" })).toBeInTheDocument()
  await user.click(blocks.getByRole("button", { name: "Add block" }))
  expect(blocks.getByRole("option", { name: /Big banner/ })).toBeInTheDocument()
  await user.keyboard("{Escape}")

  await user.click(within(main.getByRole("group", { name: "Written by" })).getByRole("button"))
  const picker = within(await screen.findByRole("dialog", { name: "Choose from Our team" }))
  expect(picker.getByRole("combobox", { name: "Search by Full name" })).toBeInTheDocument()
})

it("shows a singleton's label and its fields'", async () => {
  const { main } = await open("/admin/s/site")
  expect(await main.findByRole("textbox", { name: "Site title" })).toBeInTheDocument()
  expect(main.getByRole("heading", { name: "Whole site" })).toBeInTheDocument()
})

it("shows labels in a release", async () => {
  const list = [
    releaseItem({ entryId: "a", title: "Spring", notes: ["needs_value"], issues: [{ path: "on", message: "is required" }] }),
    releaseItem({ type: "site", entryId: null, title: null }),
  ]
  const { main } = await open("/admin/releases/r1", {
    "GET /api/releases": { data: [release({ list })] },
    "GET /api/releases/r1": { data: release({ list }) },
  })
  expect(await main.findByRole("cell", { name: "All insights" })).toBeInTheDocument()
  expect(main.getByText("Day it came out needs a value")).toBeInTheDocument()
  expect(main.getByRole("link", { name: "Whole site" })).toBeInTheDocument()
})

it("shows labels where a file is used", async () => {
  const usage = [
    { entity: "posts", kind: "collection", id: "a", title: "Spring" },
    { entity: "site", kind: "singleton", id: "site", title: null },
  ]
  await open("/admin/media?file=f1", {
    "GET /api/files": { data: { files: [mediaItem()], total: 1, maxUpload: 1e9 } },
    "GET /api/files/f1": { data: { ...mediaItem(), usage } },
  })
  const file = within(await screen.findByRole("complementary", { name: "File details" }))
  expect(await file.findByRole("link", { name: "All insights: Spring" })).toBeInTheDocument()
  expect(file.getByRole("link", { name: "Whole site" })).toBeInTheDocument()
})

it("names the fields a preview still needs by label", () => {
  mockFetch({ "GET /api/auth": { data: { needsSetup: false, user: owner } } })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PreviewProblem problem={{ needs: "values", fields: ["slug", "on"] }} fields={schema.collections.posts.fields} onRetry={() => {}} />
    </QueryClientProvider>,
  )
  expect(screen.getByText("Fill in Address and Day it came out to see the preview.")).toBeInTheDocument()
})

it("shows labels on the API page", async () => {
  const { main } = await open("/admin/c/posts/api")
  expect(await main.findByRole("link", { name: "All insights" })).toBeInTheDocument()
  expect(main.getByText(/get the fields of Our team/)).toBeInTheDocument()
})

it("names blocks and their fields by label in what has to be fixed", () => {
  const issues = [{ path: "sections.0.text", message: "is required" }]
  expect(issuesByField(issues, schema.collections.posts, post, schema)).toEqual({
    sections: ["Block 1 (Big banner), Banner line: needs a value before publishing."],
  })
  expect(issueWords(issues[0]!, schema, "posts")).toBe("Page content, block 1: Banner line needs a value")
  expect(issueWords({ path: "title", message: "is required" }, schema, "posts")).toBe("Headline needs a value")
  expect(issueWords({ path: "publishedAt", message: "is required" }, schema, null)).toBe("Published at needs a value")
})
