import { useEffect, useRef, type ComponentPropsWithRef } from "react"

export type DialogProps = Omit<ComponentPropsWithRef<"dialog">, "open" | "onClose" | "onCancel" | "aria-labelledby"> & {
  /** Asks to close: Esc was pressed, or the backdrop was clicked. The dialog stays until its owner stops rendering it. */
  onClose(): void
  /** The id of the heading that names the dialog. */
  labelledBy: string
}

/**
 * A modal dialog on the native element: the page behind it is inert, Tab stays inside, and Esc asks to close.
 * It is open for as long as it is rendered. Focus starts on the element marked `data-autofocus`, and when the
 * dialog goes away it returns to what had it before, if that is still on the page.
 */
export function Dialog({ onClose, labelledBy, className, children, onKeyDown, onClick, ...props }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const before = document.activeElement
    dialog.showModal()
    // The browser focuses the first control by itself, but this names the one that matters when it is not the first.
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus()
    return () => {
      dialog.close()
      if (before instanceof HTMLElement && before.isConnected) before.focus()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      className={[
        "m-auto flex w-full max-w-120 flex-col gap-3 rounded-md border border-solid border-line bg-surface p-4 text-text shadow-key backdrop:bg-text/40",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault()
          onClose()
        }
      }}
      // The browser's own Esc handling would close the dialog behind React's back.
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        onClick?.(event)
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === event.currentTarget) onClose()
      }}
      {...props}
    >
      {children}
    </dialog>
  )
}
