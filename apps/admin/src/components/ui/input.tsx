import type { ComponentPropsWithRef } from "react"

/** What every text-like control looks like apart from its height, so inputs, text areas and selects match. */
export const controlLook =
  "w-full rounded-sm border border-solid border-line-strong bg-surface px-2 text-base text-text placeholder:text-muted " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus " +
  "aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-60"

/** The look of a control that is one row tall. A text area sets its own height instead. */
export const controlClasses = `h-ctl ${controlLook}`

export function Input({ type = "text", className, ...props }: ComponentPropsWithRef<"input">) {
  return <input type={type} className={[controlClasses, className].filter(Boolean).join(" ")} {...props} />
}
