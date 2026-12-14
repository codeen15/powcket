import type { ReactNode } from "react"

/**
 * The bar at the top of a page: its title on the left, its buttons on the right. Its row is always as tall as a button,
 * with or without buttons, so the title stays in the same place on every page and while moving between them.
 */
export function PageBar({ children }: { children: ReactNode }) {
  return (
    <header className="shrink-0 border-b border-solid border-line px-pad py-3">
      <div className="flex min-h-ctl items-center gap-2.5">{children}</div>
    </header>
  )
}
