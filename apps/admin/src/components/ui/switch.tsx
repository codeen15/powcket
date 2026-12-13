import type { ComponentPropsWithRef } from "react"

export type SwitchProps = Omit<ComponentPropsWithRef<"button">, "onChange" | "role" | "value"> & {
  checked: boolean
  onCheckedChange(checked: boolean): void
}

const track =
  "relative inline-flex h-ctl-sm w-9 shrink-0 items-center rounded-full border border-solid border-line-strong p-0 transition-colors duration-(--press) motion-reduce:transition-none " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-offset-(length:--focus-w) focus-visible:outline-focus " +
  "aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-60"

/** An on and off button. Space and Enter flip it, as they do any button. */
export function Switch({ checked, onCheckedChange, className, onClick, ...props }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={[track, checked ? "bg-accent border-accent-edge" : "bg-surface-3", className].filter(Boolean).join(" ")}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) onCheckedChange(!checked)
      }}
      {...props}
    >
      <span
        aria-hidden="true"
        className={[
          "pointer-events-none block size-4 rounded-full transition-transform duration-(--press) motion-reduce:transition-none",
          checked ? "translate-x-4 bg-on-accent" : "translate-x-0.5 bg-muted",
        ].join(" ")}
      />
    </button>
  )
}
