import type { ReactNode } from "react"

const tones = {
  plain: "bg-surface-2 text-muted ring-line",
  accent: "bg-accent-soft text-accent-text ring-accent-soft",
} as const

/** A short word about a row, such as "Required" or "Unsaved". The word carries the meaning, not the colour. */
export function Tag({ tone = "plain", children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={`rounded-sm px-1.5 text-xs leading-5 font-normal whitespace-nowrap ring-1 ring-inset ${tones[tone]}`}>{children}</span>
}

/** A comma for screen readers between the parts of a row that sit apart on screen. */
export function Sep() {
  return <span className="sr-only">, </span>
}
