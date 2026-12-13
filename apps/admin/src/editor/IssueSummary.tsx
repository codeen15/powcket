import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle"

/** How many fields the server says need a value. Pressing it goes to the first of them. */
export function IssueSummary({ count, onGo }: { count: number; onGo(): void }) {
  if (count === 0) return null
  return (
    <button
      type="button"
      onClick={onGo}
      className="flex items-center gap-2 self-start rounded-sm border border-solid border-danger bg-surface-2 px-2 py-1 text-sm font-semibold text-danger focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
    >
      <WarningCircleIcon aria-hidden="true" weight="bold" className="size-4 shrink-0" />
      {count === 1 ? "1 field needs a value before publishing" : `${count} fields need a value before publishing`}
    </button>
  )
}
