import type { ComponentPropsWithRef } from "react"

export function Label({ className, ...props }: ComponentPropsWithRef<"label">) {
  return <label className={["text-sm font-semibold text-text", className].filter(Boolean).join(" ")} {...props} />
}
