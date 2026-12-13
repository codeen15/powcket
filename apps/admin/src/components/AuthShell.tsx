import type { ReactNode } from "react"
import { Mark } from "./Mark.tsx"

/** The page around the login and join forms: the mark, a title and the form. */
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center bg-body p-pad text-text">
      <div className="flex w-full max-w-96 flex-col gap-3">
        <div className="flex items-center gap-2 text-lg font-semibold">
          <Mark className="size-ctl" />
          <span>powcket</span>
        </div>
        <section className="flex flex-col gap-3 rounded-md border border-solid border-line bg-surface p-pad">
          <h1 className="text-xl font-bold">{title}</h1>
          {children}
        </section>
      </div>
    </main>
  )
}
