import type { ComponentPropsWithRef } from "react"
import { controlLook } from "./input.tsx"

export type TextareaProps = ComponentPropsWithRef<"textarea"> & {
  /** Whether the person can drag it taller. Off for one that sizes itself. */
  resize?: "none" | "y"
}

// No fixed height: the rows, or the script that sizes it, decide how tall it is.
export function Textarea({ className, rows = 1, resize = "none", ...props }: TextareaProps) {
  return <textarea rows={rows} className={[controlLook, "min-h-ctl py-1", resize === "y" ? "resize-y" : "resize-none", className].filter(Boolean).join(" ")} {...props} />
}
