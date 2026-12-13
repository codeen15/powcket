import { useId, type ReactNode } from "react"
import { Key } from "./Key.tsx"
import { Dialog } from "./ui/dialog.tsx"

/** Asks before doing something. Cancel has focus first, so Enter alone never does it. */
export function Confirm({
  title,
  body,
  children,
  action,
  cancel = "Cancel",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string
  body?: string
  /** Shown below the body, such as a list of what is affected. */
  children?: ReactNode
  action: string
  cancel?: string
  danger?: boolean
  /** The action is under way. Its button is off, so a second press can't send it twice. */
  busy?: boolean
  onConfirm(): void
  onCancel(): void
}) {
  const id = useId()
  return (
    <Dialog labelledBy={id} onClose={onCancel}>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {body ? <p>{body}</p> : null}
      {children}
      <div className="flex justify-end gap-2">
        <Key data-autofocus onClick={onCancel}>
          {cancel}
        </Key>
        <Key variant={danger ? "danger" : "primary"} disabled={busy} onClick={onConfirm}>
          {action}
        </Key>
      </div>
    </Dialog>
  )
}
