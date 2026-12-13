import { FileCodeIcon } from "@phosphor-icons/react/dist/csr/FileCode"
import { LockSimpleIcon } from "@phosphor-icons/react/dist/csr/LockSimple"
import { LockSimpleOpenIcon } from "@phosphor-icons/react/dist/csr/LockSimpleOpen"
import type { ReactNode } from "react"
import type { SchemaState } from "../api/schema.ts"
import { Key } from "../components/Key.tsx"

const banner = "flex items-center gap-2.5 border-b border-solid border-line bg-warn-soft px-pad py-2 text-warn-text"

/**
 * Where changes go. In dev, the schema file they are written to. In production, whether content types are locked to
 * the deployed file, with the key that changes it.
 */
export function LockBanner({
  state,
  busy,
  onUnlock,
  onLock,
}: {
  state: Pick<SchemaState, "mode" | "file" | "lock">
  busy: boolean
  onUnlock(): void
  onLock(): void
}) {
  if (state.mode === "dev") {
    return (
      <div className="flex items-center gap-1.5 border-b border-solid border-line px-pad py-2 text-sm text-muted">
        <FileCodeIcon aria-hidden="true" className="size-4 shrink-0" />
        <p>
          Changes are saved to <code className="text-text">{basename(state.file ?? "powcket.schema.ts")}</code>
        </p>
      </div>
    )
  }
  if (state.lock?.locked !== false) {
    return (
      <div className={banner}>
        <LockSimpleIcon aria-hidden="true" weight="fill" className="size-4 shrink-0" />
        <p className="flex-1">
          <strong>Locked in production.</strong> Content types match the deployed schema file. Unlock to edit them here, then run{" "}
          <Command>powcket pull</Command> to bring the changes into your code.
        </p>
        <Key data-unlock icon={<LockSimpleOpenIcon className="size-4" />} disabled={busy} onClick={onUnlock}>
          Unlock editing
        </Key>
      </div>
    )
  }
  return (
    <div className={banner}>
      <LockSimpleOpenIcon aria-hidden="true" weight="fill" className="size-4 shrink-0" />
      <p className="flex-1">
        <strong>{`Unlocked by ${state.lock.changedBy?.name ?? "an owner"}.`}</strong> Changes apply to the live site when you save. Run{" "}
        <Command>powcket pull</Command> to bring them into your code.
      </p>
      <Key icon={<LockSimpleIcon className="size-4" />} disabled={busy} onClick={onLock}>
        Lock
      </Key>
    </div>
  )
}

function Command({ children }: { children: ReactNode }) {
  return <code className="font-semibold">{children}</code>
}

/** The file's own name, from a path on any system. */
function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path
}
