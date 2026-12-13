import { Children, cloneElement, isValidElement, useId, type ComponentPropsWithRef, type ReactElement, type ReactNode } from "react"
import { Label } from "./label.tsx"

export function Form({ className, ...props }: ComponentPropsWithRef<"form">) {
  return <form className={["flex flex-col gap-3", className].filter(Boolean).join(" ")} noValidate {...props} />
}

type ControlProps = { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }

/** A label, one control, and the hint and error for it, tied together for assistive technology. */
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: ReactNode; children: ReactElement<ControlProps> }) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const control = Children.only(children)
  if (!isValidElement(control)) throw new Error("Field needs one control")
  const describedBy = [hint ? hintId : null, error ? errorId : null, control.props["aria-describedby"]].filter(Boolean).join(" ")
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={control.props.id ?? id}>{label}</Label>
      {cloneElement(control, {
        id: control.props.id ?? id,
        "aria-describedby": describedBy || undefined,
        "aria-invalid": error ? true : control.props["aria-invalid"],
      })}
      {hint ? (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** An error for the whole form. Read out when it appears. */
export function FormError({ children }: { children?: ReactNode }) {
  if (!children) return null
  return (
    <p role="alert" className="rounded-sm border border-solid border-danger bg-surface-2 p-2 text-sm text-danger">
      {children}
    </p>
  )
}
