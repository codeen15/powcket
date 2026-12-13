import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { Key } from "../src/components/Key.tsx"

it("is a plain button by default", () => {
  const onClick = vi.fn()
  render(<Key onClick={onClick}>Save</Key>)
  const button = screen.getByRole("button", { name: "Save" })
  expect(button).toHaveAttribute("type", "button")
  expect(button).toHaveAttribute("data-variant", "default")
  expect(button).toHaveAttribute("data-size", "md")
  fireEvent.click(button)
  expect(onClick).toHaveBeenCalledOnce()
})

it("takes a variant, a size and an icon", () => {
  render(<Key variant="primary" size="sm" icon={<svg data-testid="icon" />}>Publish</Key>)
  const button = screen.getByRole("button", { name: "Publish" })
  expect(button).toHaveAttribute("data-variant", "primary")
  expect(button).toHaveAttribute("data-size", "sm")
  expect(screen.getByTestId("icon").closest("[aria-hidden=true]")).not.toBeNull()
})

it("can submit a form", () => {
  render(<Key type="submit">Log in</Key>)
  expect(screen.getByRole("button", { name: "Log in" })).toHaveAttribute("type", "submit")
})

it("does not press while disabled", () => {
  const onClick = vi.fn()
  render(<Key disabled onClick={onClick}>Save</Key>)
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  expect(onClick).not.toHaveBeenCalled()
})
