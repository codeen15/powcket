import type { ComponentPropsWithRef } from "react"
import { controlClasses } from "./input.tsx"

/** A native select, so the platform handles the keyboard, the list and assistive technology. */
export function Select({ className, ...props }: ComponentPropsWithRef<"select">) {
  return <select className={[controlClasses, className].filter(Boolean).join(" ")} {...props} />
}
