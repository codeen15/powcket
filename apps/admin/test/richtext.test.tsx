import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { fieldInput, type FieldContext } from "../src/fields/registry.tsx"
import { isAllowedLink } from "../src/fields/RichTextEditor.tsx"

type Doc = { type: "doc"; content?: unknown[] } | null

const context: FieldContext = { entry: {}, published: false, setFollowing: vi.fn(), following: new Set() }
const RichText = fieldInput("richtext")

/** A richtext input kept in state the way the entry editor keeps it, recording every value it reports. */
function show(initial: Doc = null, { issues = [] as string[], required = false, echoAfter = 0 } = {}) {
  const seen: Doc[] = []
  let set: (value: Doc) => void = () => {}
  function Host() {
    const [value, setValue] = useState<Doc>(initial)
    set = setValue
    return (
      <RichText
        name="body"
        field={{ type: "richtext", required }}
        value={value}
        onChange={(next: Doc) => {
          seen.push(next)
          // A parent that saves, or re-renders late, hands the value back after the editor has moved on.
          if (echoAfter) setTimeout(() => setValue(next), echoAfter)
          else setValue(next)
        }}
        issues={issues}
        context={context}
      />
    )
  }
  const view = render(<Host />)
  return { seen, setFromOutside: (value: Doc) => act(() => set(value)), ...view }
}

const typist = () => userEvent.setup()

/**
 * Types one key at a time. ProseMirror reads typed text back from the page a moment after the keystroke, and a key
 * that comes before it has finished is lost, so each key waits until the editor has reported its effect.
 */
async function write(user: ReturnType<typeof typist>, seen: Doc[], keys: string[]) {
  for (const key of keys) {
    const before = seen.length
    await user.keyboard(key)
    await waitFor(() => expect(seen.length).toBeGreaterThan(before))
  }
}
const letters = (text: string) => [...text]

/** The editor itself, once it has loaded. */
const editor = async () => await screen.findByRole("textbox", { name: "Body" })
const last = (seen: Doc[]) => seen[seen.length - 1]

/** Pastes HTML the way a browser hands it over. */
function paste(target: HTMLElement, html: string, text = "") {
  fireEvent.paste(target, { clipboardData: { getData: (type: string) => (type === "text/html" ? html : type === "text/plain" ? text : ""), types: ["text/html", "text/plain"], files: [], items: [] } })
}

describe("rich text field", () => {
  // First in the file: the editor is fetched once, so only the first field shown has to wait for it.
  it("keeps its label while the editor loads", async () => {
    show()
    expect(screen.getByLabelText("Body")).toHaveAttribute("aria-busy", "true")
    expect(screen.getByText("Loading the editor")).toBeInTheDocument()
    expect(await editor()).toBeInTheDocument()
    expect(screen.queryByText("Loading the editor")).toBeNull()
  })

  it("is labelled and is a multi-line text box", async () => {
    show()
    const box = await editor()
    expect(box).toHaveAttribute("role", "textbox")
    expect(box).toHaveAttribute("aria-multiline", "true")
    expect(box).toHaveAttribute("contenteditable", "true")
  })

  it("marks a required field and ties issues to the box", async () => {
    show(null, { required: true, issues: ["Write something."] })
    const box = await editor()
    expect(box).toHaveAttribute("aria-required", "true")
    expect(box).toHaveAttribute("aria-invalid", "true")
    expect(document.getElementById(box.getAttribute("aria-describedby")!)).toHaveTextContent("Write something.")
  })

  it("has a toolbar of named buttons that report whether they apply", async () => {
    show()
    await editor()
    for (const name of ["Bold", "Italic", "Link", "Heading 2", "Heading 3", "Bulleted list", "Numbered list", "Quote"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false")
    }
  })

  it("turns bold on and off for the selection", async () => {
    const user = typist()
    const { seen } = show()
    const box = await editor()
    await user.click(box)
    const bold = screen.getByRole("button", { name: "Bold" })
    await user.click(bold)
    expect(bold).toHaveAttribute("aria-pressed", "true")
    await write(user, seen, letters("strong"))
    await waitFor(() => expect(box.querySelector("strong")).toHaveTextContent("strong"))
    await user.click(bold)
    expect(bold).toHaveAttribute("aria-pressed", "false")
  })

  it("makes a heading and a list of the paragraph the cursor is in", async () => {
    const user = typist()
    const { seen } = show()
    const box = await editor()
    await user.click(box)
    await write(user, seen, letters("Title"))
    await user.click(screen.getByRole("button", { name: "Heading 2" }))
    expect(screen.getByRole("button", { name: "Heading 2" })).toHaveAttribute("aria-pressed", "true")
    expect(last(seen)).toMatchObject({ content: [{ type: "heading", attrs: { level: 2 } }] })
    await user.click(screen.getByRole("button", { name: "Heading 2" }))
    await user.click(screen.getByRole("button", { name: "Bulleted list" }))
    expect(last(seen)).toMatchObject({ content: [{ type: "bulletList" }] })
    await user.click(screen.getByRole("button", { name: "Bulleted list" }))
    await user.click(screen.getByRole("button", { name: "Numbered list" }))
    expect(last(seen)).toMatchObject({ content: [{ type: "orderedList" }] })
    await user.click(screen.getByRole("button", { name: "Numbered list" }))
    await user.click(screen.getByRole("button", { name: "Quote" }))
    expect(last(seen)).toMatchObject({ content: [{ type: "blockquote" }] })
  })

  it("reports typing as a doc", async () => {
    const user = typist()
    const { seen } = show()
    await user.click(await editor())
    await write(user, seen, letters("Hello"))
    expect(last(seen)).toEqual({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] })
  })

  it("reports null when there is no text", async () => {
    const user = typist()
    const { seen } = show()
    await user.click(await editor())
    await write(user, seen, letters("Hi"))
    expect(last(seen)).not.toBeNull()
    await write(user, seen, ["{Backspace}", "{Backspace}"])
    expect(last(seen)).toBeNull()
  })

  it("starts from the value it is given", async () => {
    show({ type: "doc", content: [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Given" }] }] })
    const box = await editor()
    expect(box.querySelector("h3")).toHaveTextContent("Given")
  })

  it("follows a value changed from outside without reporting it back", async () => {
    const { seen, setFromOutside } = show()
    const box = await editor()
    setFromOutside({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Loaded" }] }] })
    await waitFor(() => expect(box).toHaveTextContent("Loaded"))
    setFromOutside(null)
    await waitFor(() => expect(box).not.toHaveTextContent("Loaded"))
    expect(seen).toEqual([])
  })

  it("keeps fast typing when the parent hands each value back late", async () => {
    const user = userEvent.setup({ delay: 8 })
    const { seen } = show(null, { echoAfter: 30 })
    const box = await editor()
    await user.click(box)
    // No wait between keys: the value of the first key comes back after a few more keys have been typed.
    await user.keyboard("abcdefgh")
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(box).toHaveTextContent("abcdefgh")
    expect(last(seen)).toEqual({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "abcdefgh" }] }] })
  })

  it("replaces the content with a value that is really new", async () => {
    const user = typist()
    const { seen, setFromOutside } = show(null, { echoAfter: 10 })
    const box = await editor()
    await user.click(box)
    await write(user, seen, letters("old"))
    await waitFor(() => expect(box).toHaveTextContent("old"))
    await new Promise((resolve) => setTimeout(resolve, 60))
    const other = { type: "doc" as const, content: [{ type: "paragraph", content: [{ type: "text", text: "another entry" }] }] }
    setFromOutside(other)
    await waitFor(() => expect(box).toHaveTextContent("another entry"))
    expect(box).not.toHaveTextContent("old")
    setFromOutside(null)
    await waitFor(() => expect(box).not.toHaveTextContent("another entry"))
  })

  it("keeps only what the schema allows when HTML is pasted", async () => {
    const { seen } = show()
    const box = await editor()
    paste(
      box,
      '<p>Intro <b>bold</b> and <span style="color:red;font-size:30px">styled</span></p>' +
        '<table><tbody><tr><td>cell</td></tr></tbody></table>' +
        '<img src="https://example.com/a.png" alt="pic">' +
        "<h1>Big</h1><h3>Small</h3><pre><code>let x</code></pre><p><u>under</u> <s>struck</s> <code>mono</code></p>",
    )
    await waitFor(() => expect(last(seen)).not.toBeNull())
    const json = JSON.stringify(last(seen))
    expect(json).toContain("Intro ")
    expect(json).toContain('"bold"')
    expect(json).toContain("styled")
    expect(json).toContain("cell")
    for (const gone of ["table", "image", "img", "style", "color", "underline", "strike", "code", "codeBlock", "tableCell"]) expect(json).not.toContain(`"${gone}"`)
    expect(box.querySelector("table, img, pre, code, u, s")).toBeNull()
    expect(box.innerHTML).not.toContain("style=")
    const types = new Set<string>()
    const walk = (node: any) => {
      types.add(node.type)
      for (const mark of node.marks ?? []) types.add(mark.type)
      for (const child of node.content ?? []) walk(child)
    }
    walk(last(seen))
    expect([...types].every((type) => ["doc", "paragraph", "text", "bold", "heading"].includes(type))).toBe(true)
  })

  it("drops pasted links that are not safe and keeps the ones that are", async () => {
    const { seen } = show()
    const box = await editor()
    paste(box, '<p><a href="javascript:alert(1)">bad</a> <a href="https://example.com" target="_blank" class="x">good</a> <a href="/about">path</a></p>')
    await waitFor(() => expect(last(seen)).not.toBeNull())
    const json = JSON.stringify(last(seen))
    expect(json).not.toContain("javascript")
    expect(json).toContain("https://example.com")
    expect(json).toContain("/about")
    expect(json).not.toContain("_blank")
    expect(box.querySelectorAll("a")).toHaveLength(2)
    for (const link of box.querySelectorAll("a")) expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow")
  })
})

describe("link addresses", () => {
  it.each(["https://example.com", "http://example.com/a?b=c", "mailto:a@example.com", "/about", "/", "HTTPS://EXAMPLE.COM"])("accepts %s", (url) => {
    expect(isAllowedLink(url)).toBe(true)
  })
  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "ftp://example.com", "tel:123", "//evil.example", "/\\evil.example", "/\\\\evil.example", "example.com", "about", "", "https://", "/a b"])(
    "rejects %j",
    (url) => {
      expect(isAllowedLink(url)).toBe(false)
    },
  )
})

describe("link button", () => {
  async function selectAll(user: ReturnType<typeof typist>, seen: Doc[]) {
    await user.click(await editor())
    await write(user, seen, letters("see docs"))
    // jsdom does not move the selection for keys, so select the text the way the browser would report it.
    const text = (await editor()).querySelector("p")!.firstChild!
    act(() => {
      const range = document.createRange()
      range.selectNodeContents(text)
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
    })
  }

  it("asks for an address in a popover, then links the selected text", async () => {
    const user = typist()
    const { seen } = show()
    await selectAll(user, seen)
    const open = screen.getByRole("button", { name: "Link" })
    await user.click(open)
    const address = screen.getByLabelText("Link address")
    await user.type(address, "https://example.com/docs")
    await user.click(screen.getByRole("button", { name: "Apply" }))
    expect(screen.queryByLabelText("Link address")).toBeNull()
    expect(JSON.stringify(last(seen))).toContain('"href":"https://example.com/docs"')
    const box = await editor()
    expect(box.querySelector("a")).toHaveAttribute("rel", "noopener noreferrer nofollow")
    expect(screen.getByRole("button", { name: "Link" })).toHaveAttribute("aria-pressed", "true")
  })

  it("refuses an address with another scheme and says why", async () => {
    const user = typist()
    const { seen } = show()
    await selectAll(user, seen)
    await user.click(screen.getByRole("button", { name: "Link" }))
    const address = screen.getByLabelText("Link address")
    await user.type(address, "javascript:alert(1)")
    await user.click(screen.getByRole("button", { name: "Apply" }))
    expect(screen.getByText(/Use a web address, an email \(mailto:\) or a path starting with \//)).toBeInTheDocument()
    expect(address).toBeInvalid()
    expect(JSON.stringify(last(seen))).not.toContain("javascript")
    expect((await editor()).querySelector("a")).toBeNull()
  })

  it("shows the current address and removes the link", async () => {
    const user = typist()
    const { seen } = show({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "/docs" } }] }] }],
    })
    const box = await editor()
    await user.click(box.querySelector("a")!)
    await user.click(screen.getByRole("button", { name: "Link" }))
    expect(screen.getByLabelText("Link address")).toHaveValue("/docs")
    await user.click(screen.getByRole("button", { name: "Remove" }))
    expect(box.querySelector("a")).toBeNull()
    expect(JSON.stringify(last(seen))).not.toContain("link")
    expect(JSON.stringify(last(seen))).toContain("docs")
  })

  it("applies on Enter in the address, but Enter on Remove removes", async () => {
    const user = typist()
    const { seen } = show({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "/docs" } }] }] }],
    })
    const box = await editor()
    await user.click(box.querySelector("a")!)
    await user.click(screen.getByRole("button", { name: "Link" }))
    const address = screen.getByLabelText("Link address")
    await user.clear(address)
    await user.type(address, "/guide{Enter}")
    expect(screen.queryByLabelText("Link address")).toBeNull()
    expect(JSON.stringify(last(seen))).toContain('"href":"/guide"')

    await user.click(box.querySelector("a")!)
    await user.click(screen.getByRole("button", { name: "Link" }))
    await user.tab()
    await user.tab()
    expect(screen.getByRole("button", { name: "Remove" })).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(box.querySelector("a")).toBeNull()
    expect(JSON.stringify(last(seen))).not.toContain("link")
  })

  it("returns focus to the editor when the panel closes by Escape or by the Link key", async () => {
    const user = typist()
    const { seen } = show()
    await selectAll(user, seen)
    const box = await editor()
    await user.click(screen.getByRole("button", { name: "Link" }))
    expect(screen.getByLabelText("Link address")).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(screen.queryByLabelText("Link address")).toBeNull()
    await waitFor(() => expect(box).toHaveFocus())

    await user.click(screen.getByRole("button", { name: "Link" }))
    expect(screen.getByLabelText("Link address")).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Link" }))
    expect(screen.queryByLabelText("Link address")).toBeNull()
    await waitFor(() => expect(box).toHaveFocus())
  })

  it("closes without changing anything on Escape", async () => {
    const user = typist()
    const { seen } = show()
    await selectAll(user, seen)
    await user.click(screen.getByRole("button", { name: "Link" }))
    await user.type(screen.getByLabelText("Link address"), "/x{Escape}")
    expect(screen.queryByLabelText("Link address")).toBeNull()
    expect(JSON.stringify(last(seen))).not.toContain("/x")
  })
})
