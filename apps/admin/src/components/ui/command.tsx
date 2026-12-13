import type { ComponentPropsWithRef } from "react"
import { controlClasses } from "./input.tsx"

/**
 * The parts of a search-and-choose list: a search box that owns the keyboard, and a listbox of options. The box
 * names the active option with `aria-activedescendant`, so focus never leaves it. The owner decides which option is active.
 */

export function CommandInput({ className, ...props }: ComponentPropsWithRef<"input">) {
  return (
    <input
      type="search"
      role="combobox"
      aria-expanded="true"
      aria-autocomplete="list"
      autoComplete="off"
      className={[controlClasses, className].filter(Boolean).join(" ")}
      {...props}
    />
  )
}

export function CommandList({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div role="listbox" className={["flex flex-col overflow-y-auto", className].filter(Boolean).join(" ")} {...props} />
}

export function CommandItem({ active, className, ...props }: ComponentPropsWithRef<"div"> & { active?: boolean }) {
  return (
    <div
      role="option"
      data-active={active || undefined}
      className={[
        "flex min-h-ctl cursor-pointer items-center gap-2 rounded-sm px-2 text-base text-text data-active:bg-surface-3 hover:bg-surface-2 aria-selected:font-semibold",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  )
}

export function CommandEmpty({ className, ...props }: ComponentPropsWithRef<"p">) {
  return <p className={["px-2 py-3 text-base text-muted", className].filter(Boolean).join(" ")} {...props} />
}
