import type { ComponentPropsWithRef } from "react"
import { controlClasses } from "./input.tsx"

export function Textarea({ className, rows = 1, ...props }: ComponentPropsWithRef<"textarea">) {
  return <textarea rows={rows} className={[controlClasses, "h-auto min-h-ctl resize-none py-1", className].filter(Boolean).join(" ")} {...props} />
}
