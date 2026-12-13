import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fieldInput, type FieldContext } from "../src/fields/registry.tsx"

// The lazy editors' chunks fail to load, as after a deploy removed the files the open page asks for.
vi.mock("../src/fields/RichTextEditor.tsx", () => {
  throw new TypeError("Failed to fetch dynamically imported module")
})
vi.mock("../src/blocks/BlocksInput.tsx", () => {
  throw new TypeError("Failed to fetch dynamically imported module")
})

const context: FieldContext = { entry: {}, published: false, setFollowing: vi.fn(), following: new Set() }
const Text = fieldInput("text")
const RichText = fieldInput("richtext")
const Blocks = fieldInput("blocks")

beforeEach(() => {
  // React reports each error a boundary catches.
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

function Form() {
  const [title, setTitle] = useState("")
  return (
    <div>
      <Text name="title" field={{ type: "text" }} value={title} onChange={setTitle} issues={[]} context={context} />
      <RichText name="body" field={{ type: "richtext", required: true }} value={null} onChange={() => {}} issues={[]} context={context} />
      <Blocks name="sections" field={{ type: "blocks", allow: ["hero"] }} value={[]} onChange={() => {}} issues={[]} context={context} />
    </div>
  )
}

const MESSAGE = "This field couldn't load. Reload the page to edit it."

it("keeps the label of a field whose editor couldn't load, says so with a Reload key, and the rest of the form works", async () => {
  render(<Form />)
  const failures = await screen.findAllByText(MESSAGE)
  expect(failures).toHaveLength(2)

  const body = screen.getByRole("group", { name: "Body" })
  expect(within(body).getByText(MESSAGE)).toBeInTheDocument()
  expect(within(body).getByRole("button", { name: "Reload" })).toBeInTheDocument()
  expect(screen.getByText("Required")).toBeInTheDocument() // The field shell around it stays

  const sections = screen.getByRole("group", { name: "Sections" })
  expect(within(sections).getByText(MESSAGE)).toBeInTheDocument()
  expect(within(sections).getByRole("button", { name: "Reload" })).toBeInTheDocument()

  const title = screen.getByRole("textbox", { name: "Title" })
  await userEvent.setup().type(title, "Still works")
  expect(title).toHaveValue("Still works")
})
