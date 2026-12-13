import type { ComponentPropsWithRef } from "react"

const classes =
  "h-ctl w-full rounded-sm border border-solid border-line-strong bg-surface px-2 text-base text-text placeholder:text-muted " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus " +
  "aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-60"

export function Input({ type = "text", className, ...props }: ComponentPropsWithRef<"input">) {
  return <input type={type} className={[classes, className].filter(Boolean).join(" ")} {...props} />
}
