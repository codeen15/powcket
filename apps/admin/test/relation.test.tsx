import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Field, SchemaDef } from "@powcket/schema"
import { schemaQuery } from "../src/api/queries.ts"
import { fieldInput, type FieldContext } from "../src/fields/registry.tsx"
import { mockFetch } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const schema: SchemaDef = {
  collections: {
    posts: { fields: { title: { type: "text", required: true }, author: { type: "relation", to: "authors" } } },
    authors: { fields: { name: { type: "text", required: true } } },
    tags: { fields: { count: { type: "number" } } },
  },
}

type Ref = { id: string } | null
type Refs = { id: string }[]

const context: FieldContext = { entry: {}, published: false, setFollowing: vi.fn(), following: new Set() }
const Relation = fieldInput("relation")

const author = (id: string, name: string) => ({ id, name, version: 1 })
const authors = [author("a1", "Ada"), author("b2", "Bo"), author("c3", "Cy")]

type Body = { where?: Record<string, any>; limit?: number; offset?: number; orderBy?: unknown }

/** Answers authors queries the way the server would: by id list, by title search, and by page. */
function serve(rows: ReturnType<typeof author>[] = authors) {
  const queries: Body[] = []
  const mock = mockFetch({
    "POST /api/content/authors/query": ({ body }: { body: Body }) => {
      queries.push(body)
      let found = rows
      const ids = body.where?.id?.in as string[] | undefined
      if (ids) found = found.filter((row) => ids.includes(row.id))
      const text = body.where?.name?.contains as string | undefined
      if (text) found = found.filter((row) => row.name.toLowerCase().includes(text.toLowerCase()))
      return { data: found.slice(body.offset ?? 0, (body.offset ?? 0) + (body.limit ?? 50)) }
    },
  })
  return { queries, mock }
}

/** A relation input kept in state the way the entry editor keeps it, recording what it reports. */
function show<V extends Ref | Refs>(field: Field, initial: V) {
  const seen: V[] = []
  function Host() {
    const [value, setValue] = useState<V>(initial)
    return (
      <Relation
        name="author"
        field={field}
        value={value}
        onChange={(next: V) => {
          seen.push(next)
          setValue(next)
        }}
        issues={[]}
        context={context}
      />
    )
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(schemaQuery.queryKey, schema)
  render(
    <QueryClientProvider client={client}>
      <Host />
    </QueryClientProvider>,
  )
  return { seen }
}

const one: Field = { type: "relation", to: "authors" }
const many: Field = { type: "relation", to: "authors", many: true }

describe("a relation to one entry", () => {
  it("shows the linked title, loaded with one query", async () => {
    const { queries } = serve()
    show(one, { id: "b2" })
    expect(await screen.findByText("Bo")).toBeInTheDocument()
    expect(queries).toEqual([{ stage: "draft", where: { id: { in: ["b2"] } }, limit: 1 }])
  })

  it("shows the linked title as the button that opens the picker", async () => {
    serve()
    const user = userEvent.setup()
    show<Ref>(one, { id: "b2" })
    const button = await screen.findByRole("button", { name: "Author: Bo, change" })
    expect(button).toHaveTextContent("Bo")
    expect(screen.queryByRole("button", { name: "Choose entry" })).toBeNull()
    await user.click(button)
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
  })

  it("picks an author, reports their id and shows the title", async () => {
    serve()
    const user = userEvent.setup()
    const { seen } = show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    await user.click(await screen.findByRole("option", { name: "Bo" }))
    expect(seen).toEqual([{ id: "b2" }])
    expect(await screen.findByText("Bo")).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("clears the link", async () => {
    serve()
    const user = userEvent.setup()
    const { seen } = show<Ref>(one, { id: "a1" })
    await screen.findByText("Ada")
    await user.click(screen.getByRole("button", { name: "Remove Ada" }))
    expect(seen).toEqual([null])
    expect(screen.getByRole("button", { name: "Choose entry" })).toHaveFocus()
  })

  it("marks the linked entry in the picker", async () => {
    serve()
    const user = userEvent.setup()
    show<Ref>(one, { id: "a1" })
    await screen.findByText("Ada")
    await user.click(screen.getByRole("button", { name: "Author: Ada, change" }))
    expect(await screen.findByRole("option", { name: "Ada" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("option", { name: "Bo" })).toHaveAttribute("aria-selected", "false")
  })
})

describe("a linked entry that is gone", () => {
  it("reads Missing entry and can be removed", async () => {
    serve()
    const user = userEvent.setup()
    const { seen } = show<Refs>(many, [{ id: "a1" }, { id: "gone" }])
    expect(await screen.findByText("Missing entry")).toBeInTheDocument()
    expect(screen.getByText("Ada")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Remove Missing entry" }))
    expect(seen).toEqual([[{ id: "a1" }]])
  })

  it("does not call an entry missing while its title is still loading", async () => {
    serve()
    show<Ref>(one, { id: "a1" })
    expect(screen.queryByText("Missing entry")).toBeNull()
    await screen.findByText("Ada")
  })
})

describe("a relation to many entries", () => {
  it("adds several in the picker, which stays open", async () => {
    serve()
    const user = userEvent.setup()
    const { seen } = show<Refs>(many, [])
    await user.click(screen.getByRole("button", { name: "Add entries" }))
    await user.click(await screen.findByRole("option", { name: "Cy" }))
    await user.click(screen.getByRole("option", { name: "Ada" }))
    expect(seen.at(-1)).toEqual([{ id: "c3" }, { id: "a1" }])
    expect(screen.getByRole("option", { name: "Cy" })).toHaveAttribute("aria-selected", "true")
    await user.click(screen.getByRole("button", { name: "Done" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    const list = screen.getByRole("list")
    await waitFor(() => expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("Cy"),
      expect.stringContaining("Ada"),
    ]))
  })

  it("never adds an entry twice: picking a linked one takes it out", async () => {
    serve()
    const user = userEvent.setup()
    const { seen } = show<Refs>(many, [{ id: "a1" }])
    await screen.findByText("Ada")
    await user.click(screen.getByRole("button", { name: "Add entries" }))
    await user.click(await screen.findByRole("option", { name: "Ada" }))
    expect(seen).toEqual([[]])
  })

  it("moves an entry up and down, and keeps focus on the button it used", async () => {
    serve()
    const user = userEvent.setup()
    const { seen } = show<Refs>(many, [{ id: "a1" }, { id: "b2" }, { id: "c3" }])
    await screen.findByText("Cy")
    expect(screen.getByRole("button", { name: "Move Ada up" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Move Cy down" })).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Move Cy up" }))
    expect(seen.at(-1)).toEqual([{ id: "a1" }, { id: "c3" }, { id: "b2" }])
    expect(screen.getByRole("button", { name: "Move Cy up" })).toHaveFocus()

    await user.click(screen.getByRole("button", { name: "Move Ada down" }))
    expect(seen.at(-1)).toEqual([{ id: "c3" }, { id: "a1" }, { id: "b2" }])
    expect(screen.getByRole("button", { name: "Move Ada down" })).toHaveFocus()
  })

  it("removes an entry", async () => {
    serve()
    const user = userEvent.setup()
    const { seen } = show<Refs>(many, [{ id: "a1" }, { id: "b2" }])
    await screen.findByText("Bo")
    await user.click(screen.getByRole("button", { name: "Remove Ada" }))
    expect(seen).toEqual([[{ id: "b2" }]])
  })

  it("asks for every linked title in one query", async () => {
    const { queries } = serve()
    show<Refs>(many, [{ id: "c3" }, { id: "a1" }])
    await screen.findByText("Cy")
    expect(queries).toHaveLength(1)
    expect(queries[0]!.where).toEqual({ id: { in: ["a1", "c3"] } })
  })
})

describe("the picker", () => {
  it("is a dialog with focus in its search box, and Esc closes it and returns focus", async () => {
    serve()
    const user = userEvent.setup()
    show<Ref>(one, null)
    const opener = screen.getByRole("button", { name: "Choose entry" })
    await user.click(opener)
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveAccessibleName("Choose from Authors")
    const search = within(dialog).getByRole("combobox", { name: "Search by name" })
    expect(search).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(opener).toHaveFocus()
  })

  it("also closes on the cancel event a real browser sends for Esc, and returns focus", async () => {
    serve()
    const user = userEvent.setup()
    show<Ref>(one, null)
    const opener = screen.getByRole("button", { name: "Choose entry" })
    await user.click(opener)
    const dialog = await screen.findByRole("dialog")
    fireEvent(dialog, new Event("cancel", { cancelable: true }))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(opener).toHaveFocus()
  })

  it("stays open when the dialog itself is clicked, as on its padding", async () => {
    serve()
    const user = userEvent.setup()
    show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    await user.click(await screen.findByRole("dialog"))
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("picks nothing with Enter while the results are for an earlier search", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Body
        const text = body.where?.name?.contains as string | undefined
        // Only the filtered search waits, so the earlier list is on screen while it loads.
        if (text) await gate
        const rows = text ? authors.filter((row) => row.name.toLowerCase().includes(text)) : authors
        return new Response(JSON.stringify({ data: rows }), { status: 200, headers: { "content-type": "application/json" } })
      }),
    )
    const user = userEvent.setup()
    const { seen } = show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    await screen.findByRole("option", { name: "Ada" })
    await user.type(screen.getByRole("combobox"), "bo")
    // Typed, but the answer for "bo" has not arrived: the list still shows Ada and the rest, and is marked busy.
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-busy", "true")
    await user.keyboard("{Enter}")
    await user.click(screen.getByRole("option", { name: "Ada" }))
    expect(seen).toEqual([])
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    release()
    await waitFor(() => expect(screen.queryByRole("option", { name: "Ada" })).toBeNull())
    expect(screen.getByRole("listbox")).not.toHaveAttribute("aria-busy")
    await user.keyboard("{Enter}")
    expect(seen).toEqual([{ id: "b2" }])
  })

  it("does not say there are no entries, or offer more, for an earlier search's results", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Body
        const text = body.where?.name?.contains as string | undefined
        if (text) await gate
        const rows = text ? [] : Array.from({ length: 20 }, (_, n) => author(`x${n}`, `Person ${n}`))
        return new Response(JSON.stringify({ data: rows }), { status: 200, headers: { "content-type": "application/json" } })
      }),
    )
    const user = userEvent.setup()
    show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    await screen.findByRole("option", { name: "Person 0" })
    expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument()
    await user.type(screen.getByRole("combobox"), "zz")
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull()
    release()
    expect(await screen.findByText("No entries found.")).toBeInTheDocument()
  })

  it("searches drafts by title after a pause", async () => {
    const { queries } = serve()
    const user = userEvent.setup()
    show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    await screen.findByRole("option", { name: "Ada" })
    await user.type(screen.getByRole("combobox"), "bo")
    await waitFor(() => expect(screen.queryByRole("option", { name: "Ada" })).toBeNull())
    expect(screen.getByRole("option", { name: "Bo" })).toBeInTheDocument()
    expect(queries.filter((query) => query.where?.name)).toEqual([
      { stage: "draft", where: { name: { contains: "bo" } }, orderBy: { createdAt: "desc" }, limit: 20, offset: 0 },
    ])
    // Newest first, and the first page is every entry.
    expect(queries[0]).toEqual({ stage: "draft", where: {}, orderBy: { createdAt: "desc" }, limit: 20, offset: 0 })
  })

  it("moves through results with the arrow keys and picks with Enter", async () => {
    serve()
    const user = userEvent.setup()
    const { seen } = show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    const search = screen.getByRole("combobox")
    const first = await screen.findByRole("option", { name: "Ada" })
    expect(search).toHaveAttribute("aria-activedescendant", first.id)
    await user.keyboard("{ArrowDown}{ArrowDown}")
    expect(search).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "Cy" }).id)
    await user.keyboard("{ArrowUp}{Enter}")
    expect(seen).toEqual([{ id: "b2" }])
  })

  it("shows 20 at a time with a button for the next 20", async () => {
    const rows = Array.from({ length: 45 }, (_, n) => author(`x${n}`, `Person ${String(n).padStart(2, "0")}`))
    serve(rows)
    const user = userEvent.setup()
    show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    await screen.findByRole("option", { name: "Person 00" })
    expect(screen.getAllByRole("option")).toHaveLength(20)
    await user.click(screen.getByRole("button", { name: "Load more" }))
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(40))
    await user.click(screen.getByRole("button", { name: "Load more" }))
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(45))
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull()
  })

  it("says so when nothing matches", async () => {
    serve()
    const user = userEvent.setup()
    show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    await user.type(screen.getByRole("combobox"), "zzz")
    expect(await screen.findByText("No entries found.")).toBeInTheDocument()
  })

  it("reads Untitled for an entry with no title", async () => {
    serve([author("a1", "  ")])
    const user = userEvent.setup()
    show<Ref>(one, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    expect(await screen.findByRole("option", { name: "Untitled" })).toBeInTheDocument()
  })

  it("has no search box for a collection with no title field", async () => {
    mockFetch({ "POST /api/content/tags/query": { data: [{ id: "t1" }] } })
    const user = userEvent.setup()
    show<Ref>({ type: "relation", to: "tags" }, null)
    await user.click(screen.getByRole("button", { name: "Choose entry" }))
    expect(await screen.findByRole("option", { name: "Untitled" })).toBeInTheDocument()
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.getByRole("listbox")).toBeInTheDocument()
  })
})
