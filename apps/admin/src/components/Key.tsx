import type { ComponentPropsWithRef, ReactNode } from "react"

export type KeyVariant = "default" | "primary" | "ghost" | "danger"
export type KeySize = "md" | "sm"

export type KeyProps = ComponentPropsWithRef<"button"> & {
  variant?: KeyVariant
  size?: KeySize
  /** Shown before the label. Hidden from assistive technology, so an icon-only Key needs an aria-label. */
  icon?: ReactNode
}

// A button with a solid bottom edge that moves down when pressed, like a key on a keyboard.
const base =
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border border-solid font-semibold select-none " +
  "transition-[translate,box-shadow] duration-(--press) motion-reduce:transition-none " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus " +
  "disabled:cursor-not-allowed disabled:opacity-60"

const pressable = "enabled:active:translate-y-(--edge-h) enabled:active:shadow-none"

const variants: Record<KeyVariant, string> = {
  default: `bg-surface text-text border-line shadow-key enabled:hover:bg-surface-2 ${pressable}`,
  primary: `bg-accent text-on-accent border-accent-edge shadow-key-accent ${pressable}`,
  danger: `bg-surface text-danger border-line shadow-key enabled:hover:bg-surface-2 ${pressable}`,
  ghost: "bg-transparent text-muted border-transparent enabled:hover:bg-surface-2 enabled:hover:text-text enabled:active:bg-surface-3",
}

const sizes: Record<KeySize, { label: string; iconOnly: string }> = {
  md: { label: "h-ctl px-3 text-base", iconOnly: "h-ctl w-ctl px-0 text-base" },
  sm: { label: "h-ctl-sm px-2 text-sm", iconOnly: "h-ctl-sm w-ctl-sm px-0 text-sm" },
}

export function Key({ variant = "default", size = "md", icon, type = "button", className, children, ...props }: KeyProps) {
  const iconOnly = icon != null && (children == null || children === false)
  const classes = [base, variants[variant], iconOnly ? sizes[size].iconOnly : sizes[size].label, className].filter(Boolean).join(" ")
  return (
    <button type={type} data-variant={variant} data-size={size} className={classes} {...props}>
      {icon != null && (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {icon}
        </span>
      )}
      {children}
    </button>
  )
}
