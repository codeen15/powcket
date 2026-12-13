import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { StrictMode, useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Field } from "@powcket/schema"
import { fieldInput, type FieldContext, type FieldProps } from "../src/fields/registry.tsx"
import { jsonErrorAt } from "../src/fields/JsonInput.tsx"
import { labelOf } from "../src/schema/label.ts"

const context = (over: Partial<FieldContext> = {}): FieldContext => ({
  entry: {},
  published: false,
  setFollowing: vi.fn(),
  following: new Set(),
  ...over,
})

/** Renders the input the registry has for this field, with props that do nothing unless a test gives them. */
function show(name: string, field: Field, props: Partial<FieldProps<any>> = {}) {
  const Input = fieldInput(field.type)
  const onChange = vi.fn()
  const view = render(<Input name={name} field={field} value={null} onChange={onChange} issues={[]} context={context()} {...props} />)
  return { onChange, ...view }
}

afterEach(() => vi.restoreAllMocks())

describe("labels", () => {
  const cases: [string, Field][] = [
    ["seoTitle", { type: "text" }],
    ["slug", { type: "slug", from: "title" }],
    ["price", { type: "number" }],
    ["featured", { type: "boolean" }],
    ["publishedAt", { type: "date" }],
    ["kind", { type: "select", options: ["a", "b"] }],
    ["extra", { type: "json" }],
    ["cover", { type: "media" }],
  ]
  it.each(cases)("%s has a label", (name, field) => {
    show(name, field)
    expect(screen.getByLabelText(labelOf(name))).toBeInTheDocument()
  })

  it("marks a required field", () => {
    show("title", { type: "text", required: true })
    expect(screen.getByLabelText("Title")).toBeRequired()
    expect(screen.getByText("Required")).toBeInTheDocument()
  })

  it("does not mark one that is optional", () => {
    show("title", { type: "text" })
    expect(screen.queryByText("Required")).toBeNull()
  })
})

describe("issues", () => {
  it("ties them to the input", () => {
    show("title", { type: "text" }, { issues: ["Add a title.", "Keep it short."] })
    const input = screen.getByLabelText("Title")
    expect(input).toBeInvalid()
    const described = input.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent)
    expect(described.join(" ")).toContain("Add a title.")
    expect(described.join(" ")).toContain("Keep it short.")
  })

  it("is valid without them", () => {
    show("title", { type: "text" })
    expect(screen.getByLabelText("Title")).toBeValid()
  })
})

describe("registry", () => {
  it("answers clearly for a type that has no input yet", () => {
    // Every type the schema has today has an input, so this is a type from a newer schema.
    show("place", { type: "geo" } as unknown as Field)
    expect(screen.getByText("This field type can't be edited here yet.")).toBeInTheDocument()
  })
})

describe("text", () => {
  it("shows the value and reports typing", async () => {
    const { onChange } = show("title", { type: "text" }, { value: "Hi" })
    const input = screen.getByLabelText("Title")
    expect(input).toHaveValue("Hi")
    await userEvent.type(input, "!")
    expect(onChange).toHaveBeenCalledWith("Hi!")
  })

  it("grows with its content", () => {
    let height = 20
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(() => height)
    const { rerender } = show("summary", { type: "text" }, { value: "short" })
    const area = screen.getByLabelText("Summary")
    expect(area.tagName).toBe("TEXTAREA")
    expect(area).toHaveStyle({ height: "20px" })
    height = 90
    const Input = fieldInput("text")
    rerender(<Input name="summary" field={{ type: "text" }} value={"a\nlot\nof\ntext"} onChange={vi.fn()} issues={[]} context={context()} />)
    expect(area).toHaveStyle({ height: "90px" })
  })
})

describe("number", () => {
  it("sends a number", () => {
    const { onChange } = show("price", { type: "number" }, { value: 4 })
    const input = screen.getByLabelText("Price")
    expect(input).toHaveValue(4)
    fireEvent.change(input, { target: { value: "12.5" } })
    expect(onChange).toHaveBeenLastCalledWith(12.5)
  })

  it("sends null for empty", () => {
    const { onChange } = show("price", { type: "number" }, { value: 4 })
    fireEvent.change(screen.getByLabelText("Price"), { target: { value: "" } })
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it("keeps zero", () => {
    show("price", { type: "number" }, { value: 0 })
    expect(screen.getByLabelText("Price")).toHaveValue(0)
  })
})

describe("boolean", () => {
  it("is a switch that flips", async () => {
    const { onChange } = show("featured", { type: "boolean" }, { value: false })
    const toggle = screen.getByRole("switch", { name: "Featured" })
    expect(toggle).toHaveAttribute("aria-checked", "false")
    await userEvent.click(toggle)
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it("flips back, and treats nothing as off", async () => {
    const { onChange, unmount } = show("featured", { type: "boolean" }, { value: true })
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true")
    await userEvent.click(screen.getByRole("switch"))
    expect(onChange).toHaveBeenCalledWith(false)
    unmount()
    show("featured", { type: "boolean" }, { value: undefined })
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false")
  })

  it("says on or off in words", () => {
    show("featured", { type: "boolean" }, { value: true })
    expect(screen.getByText("On")).toBeInTheDocument()
  })

  it("answers to the keyboard", async () => {
    const { onChange } = show("featured", { type: "boolean" }, { value: false })
    screen.getByRole("switch").focus()
    await userEvent.keyboard(" ")
    expect(onChange).toHaveBeenCalledWith(true)
  })
})

describe("select", () => {
  const field: Field = { type: "select", options: ["draft", "final"] }

  it("offers an empty choice unless required", () => {
    show("stage", field, { value: null })
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["None", "draft", "final"])
  })

  it("has no empty choice when required and chosen", () => {
    show("stage", { ...field, required: true } as Field, { value: "draft" })
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["draft", "final"])
  })

  it("asks to choose when required and still empty", () => {
    show("stage", { ...field, required: true } as Field, { value: null })
    expect(screen.getByLabelText("Stage")).toHaveValue("")
    expect(screen.getByRole("option", { name: "Choose an option" })).toBeDisabled()
  })

  it("sends the choice, or null for the empty one", async () => {
    const { onChange } = show("stage", field, { value: "draft" })
    await userEvent.selectOptions(screen.getByLabelText("Stage"), "final")
    expect(onChange).toHaveBeenLastCalledWith("final")
    await userEvent.selectOptions(screen.getByLabelText("Stage"), "None")
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
})

describe("date", () => {
  const stored = new Date(2026, 11, 13, 9, 30).toISOString()
  const midnight = new Date(2026, 11, 13, 0, 0).toISOString()
  const date = () => screen.getByLabelText("Published at")
  const time = () => screen.getByLabelText("Published at time")
  // jsdom does not know when a segment is half typed, so say so.
  const badInput = (input: HTMLElement, bad: boolean) => Object.defineProperty(input, "validity", { configurable: true, value: { badInput: bad } })

  it("shows the date and the time in the browser's zone, with its name", () => {
    show("publishedAt", { type: "date" }, { value: stored })
    expect(date()).toHaveValue("2026-12-13")
    expect(time()).toHaveValue("09:30")
    expect(screen.getByText(Intl.DateTimeFormat().resolvedOptions().timeZone)).toBeInTheDocument()
  })

  it("is empty with no value", () => {
    show("publishedAt", { type: "date" }, { value: null })
    expect(date()).toHaveValue("")
    expect(time()).toHaveValue("")
  })

  it("takes a date alone as the start of that day", () => {
    const { onChange } = show("publishedAt", { type: "date" }, { value: null })
    fireEvent.change(date(), { target: { value: "2026-12-13" } })
    expect(onChange).toHaveBeenLastCalledWith(midnight)
    expect(time()).toHaveValue("00:00")
  })

  it("keeps the date when the time changes", () => {
    const { onChange } = show("publishedAt", { type: "date" }, { value: stored })
    fireEvent.change(time(), { target: { value: "17:45" } })
    expect(onChange).toHaveBeenLastCalledWith(new Date(2026, 11, 13, 17, 45).toISOString())
  })

  it("keeps the time when the date changes", () => {
    const { onChange } = show("publishedAt", { type: "date" }, { value: stored })
    fireEvent.change(date(), { target: { value: "2027-01-02" } })
    expect(onChange).toHaveBeenLastCalledWith(new Date(2027, 0, 2, 9, 30).toISOString())
  })

  it("goes back to the start of the day when the time is cleared", () => {
    const { onChange } = show("publishedAt", { type: "date" }, { value: stored })
    fireEvent.change(time(), { target: { value: "" } })
    expect(onChange).toHaveBeenLastCalledWith(midnight)
    expect(time()).toHaveValue("00:00")
  })

  it("sends null when the date is cleared", () => {
    const { onChange } = show("publishedAt", { type: "date" }, { value: stored })
    fireEvent.change(date(), { target: { value: "" } })
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(time()).toHaveValue("")
  })

  it("sends nothing while a part is half typed", () => {
    const { onChange } = show("publishedAt", { type: "date" }, { value: stored })
    // A browser reports "" with badInput set while a segment is empty.
    badInput(date(), true)
    fireEvent.change(date(), { target: { value: "" } })
    badInput(time(), true)
    fireEvent.change(time(), { target: { value: "" } })
    expect(onChange).not.toHaveBeenCalled()
  })

  it("sends the date once a half-typed one is finished", () => {
    const { onChange } = show("publishedAt", { type: "date" }, { value: stored })
    badInput(date(), true)
    fireEvent.change(date(), { target: { value: "" } })
    badInput(date(), false)
    fireEvent.change(date(), { target: { value: "2026-12-20" } })
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenLastCalledWith(new Date(2026, 11, 20, 9, 30).toISOString())
  })

  it("shows a value that comes from outside", () => {
    const { rerender } = show("publishedAt", { type: "date" }, { value: stored })
    const Input = fieldInput("date")
    rerender(<Input name="publishedAt" field={{ type: "date" }} value={new Date(2027, 0, 5, 6, 15).toISOString()} onChange={vi.fn()} issues={[]} context={context()} />)
    expect(date()).toHaveValue("2027-01-05")
    expect(time()).toHaveValue("06:15")
  })

  it("ties the issues to both inputs", () => {
    show("publishedAt", { type: "date" }, { value: stored, issues: ["Pick a later date."] })
    expect(date()).toBeInvalid()
    expect(time()).toBeInvalid()
    expect(time().getAttribute("aria-describedby")).toBe(date().getAttribute("aria-describedby"))
  })
})

describe("json", () => {
  it("shows the value as formatted text", () => {
    show("extra", { type: "json" }, { value: { a: 1 } })
    expect(screen.getByLabelText("Extra")).toHaveValue('{\n  "a": 1\n}')
  })

  it("is a tall text area, not one line", () => {
    show("extra", { type: "json" }, { value: null })
    const area = screen.getByLabelText("Extra")
    expect(area).toHaveAttribute("rows", "6")
    expect(area.className.split(" ")).not.toContain("h-ctl")
    expect(area.className.split(" ")).toContain("resize-y")
    expect(area.className.split(" ")).not.toContain("resize-none")
  })

  it("sends what parses", () => {
    const { onChange } = show("extra", { type: "json" }, { value: null })
    fireEvent.change(screen.getByLabelText("Extra"), { target: { value: '{"a": [1, 2]}' } })
    expect(onChange).toHaveBeenLastCalledWith({ a: [1, 2] })
  })

  it("says where it is not valid, and sends nothing until it is", () => {
    const { onChange } = show("extra", { type: "json" }, { value: null })
    const input = screen.getByLabelText("Extra")
    fireEvent.change(input, { target: { value: '{\n  "a": ,\n}' } })
    expect(screen.getByText("Not valid JSON: Unexpected token at line 2")).toBeInTheDocument()
    expect(input).toBeInvalid()
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '{\n  "a": 1\n}' } })
    expect(screen.queryByText(/Not valid JSON/)).toBeNull()
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledWith({ a: 1 })
  })

  it("says where the text ends too soon", () => {
    show("extra", { type: "json" }, { value: null })
    fireEvent.change(screen.getByLabelText("Extra"), { target: { value: '{\n  "a": 1\n' } })
    expect(screen.getByText("Not valid JSON: Unexpected end at line 3")).toBeInTheDocument()
  })

  it("is null when emptied", () => {
    const { onChange } = show("extra", { type: "json" }, { value: { a: 1 } })
    fireEvent.change(screen.getByLabelText("Extra"), { target: { value: "  " } })
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it("keeps what is being typed while it is not valid", () => {
    function Host() {
      const [value, setValue] = useState<unknown>({ a: 1 })
      return <Input name="extra" field={{ type: "json" }} value={value} onChange={setValue} issues={[]} context={context()} />
    }
    const Input = fieldInput("json")
    render(<Host />)
    const area = screen.getByLabelText("Extra")
    fireEvent.change(area, { target: { value: "{" } })
    expect(area).toHaveValue("{")
  })
})

describe("media", () => {
  it("shows the id", () => {
    show("cover", { type: "media" }, { value: "med_123" })
    expect(screen.getByLabelText("Cover")).toHaveTextContent("med_123")
  })

  it("says there is no file yet", () => {
    show("cover", { type: "media" }, { value: null })
    expect(screen.getByLabelText("Cover")).toHaveTextContent("No file yet. The media library arrives in a later update.")
  })
})

describe("slug", () => {
  const field: Field = { type: "slug", from: "title" }

  it("follows the source while it is following", () => {
    const { onChange, rerender } = show("slug", field, {
      value: "hello",
      context: context({ entry: { title: "Hello" }, following: new Set(["slug"]) }),
    })
    onChange.mockClear()
    const Input = fieldInput("slug")
    rerender(<Input name="slug" field={field} value="hello" onChange={onChange} issues={[]} context={context({ entry: { title: "Hello, World!" }, following: new Set(["slug"]) })} />)
    expect(onChange).toHaveBeenLastCalledWith("hello-world")
  })

  it("fills an empty slug from the source when it opens", () => {
    const { onChange } = show("slug", field, { value: "", context: context({ entry: { title: "Hello" }, following: new Set(["slug"]) }) })
    expect(onChange).toHaveBeenCalledWith("hello")
  })

  it("leaves a slug that is there alone when it opens", () => {
    const { onChange } = show("slug", field, { value: "hello-2", context: context({ entry: { title: "Hello" }, following: new Set(["slug"]) }) })
    expect(onChange).not.toHaveBeenCalled()
  })

  it("does not follow when it is not following", () => {
    const { onChange, rerender } = show("slug", field, { value: "mine", context: context({ entry: { title: "Hello" } }) })
    const Input = fieldInput("slug")
    rerender(<Input name="slug" field={field} value="mine" onChange={onChange} issues={[]} context={context({ entry: { title: "Other" } })} />)
    expect(onChange).not.toHaveBeenCalled()
  })

  it("stops following when typed in", async () => {
    const setFollowing = vi.fn()
    const { onChange } = show("slug", field, { value: "hello", context: context({ entry: { title: "Hello" }, following: new Set(["slug"]), setFollowing }) })
    await userEvent.type(screen.getByLabelText("Slug"), "x")
    expect(setFollowing).toHaveBeenCalledWith("slug", false)
    expect(onChange).toHaveBeenLastCalledWith("hellox")
  })

  it("tidies what was typed when leaving the input", async () => {
    const { onChange } = show("slug", field, { value: "My  New Post-", context: context() })
    screen.getByLabelText("Slug").focus()
    await userEvent.tab()
    expect(onChange).toHaveBeenLastCalledWith("my-new-post")
  })

  it("offers a link that turns following back on", async () => {
    const setFollowing = vi.fn()
    const { onChange } = show("slug", field, { value: "mine", context: context({ entry: { title: "Hello" }, setFollowing }) })
    await userEvent.click(screen.getByRole("button", { name: "Follow Title" }))
    expect(setFollowing).toHaveBeenCalledWith("slug", true)
    expect(onChange).toHaveBeenLastCalledWith("hello")
  })

  it("leaves an existing slug alone when it opens in StrictMode", () => {
    const onChange = vi.fn()
    const Input = fieldInput("slug")
    render(
      <StrictMode>
        <Input name="slug" field={field} value="hello-2" onChange={onChange} issues={[]} context={context({ entry: { title: "Hello" }, following: new Set(["slug"]) })} />
      </StrictMode>,
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it("fills an empty slug once in StrictMode", () => {
    const onChange = vi.fn()
    const Input = fieldInput("slug")
    render(
      <StrictMode>
        <Input name="slug" field={field} value="" onChange={onChange} issues={[]} context={context({ entry: { title: "Hello" }, following: new Set(["slug"]) })} />
      </StrictMode>,
    )
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledWith("hello")
  })

  it("does not follow once published, even if asked to", () => {
    const { onChange, rerender } = show("slug", field, { value: "hello", context: context({ entry: { title: "Hello" }, following: new Set(["slug"]), published: true }) })
    const Input = fieldInput("slug")
    rerender(<Input name="slug" field={field} value="hello" onChange={onChange} issues={[]} context={context({ entry: { title: "Changed" }, following: new Set(["slug"]), published: true })} />)
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByText("Follows title")).toBeNull()
  })

  it("has no link while it is following", () => {
    show("slug", field, { value: "hello", context: context({ entry: { title: "Hello" }, following: new Set(["slug"]) }) })
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByText("Follows title")).toBeInTheDocument()
  })

  it("has no link once published", () => {
    show("slug", field, { value: "hello", context: context({ published: true }) })
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("has no link without a source", () => {
    show("slug", { type: "slug" }, { value: "hello" })
    expect(screen.queryByRole("button")).toBeNull()
  })
})

describe("where JSON goes wrong", () => {
  const samples = [
    "{}", "[]", "null", "true", "-0.5e+3", '"a\\u00e9\\n"', '{"a": [1, {"b": null}], "c": "d"}', " \n[1,\n2]\n ",
    "", "{", "[1,", '{"a"}', '{"a": }', "[1 2]", "01", "tru", '"a', '"\\x"', '"\\u12"', "'a'", "{a: 1}", "[1,]", '{"a":1,}', "1 2", "\"\t\"",
  ]
  it.each(samples)("agrees with the parser about %j", (text) => {
    const valid = (() => {
      try {
        JSON.parse(text)
        return true
      } catch {
        return false
      }
    })()
    const at = jsonErrorAt(text)
    expect(at === null).toBe(valid)
    if (at !== null) expect(at).toBeLessThanOrEqual(text.length)
  })
})
