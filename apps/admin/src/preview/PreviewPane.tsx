import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowClockwise"
import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/csr/ArrowSquareOut"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"
import type { EntityDef } from "@powcket/schema"
import { useId, useState } from "react"
import { Key } from "../components/Key.tsx"
import { PreviewProblem } from "./PreviewProblem.tsx"
import { usePreview } from "./usePreview.ts"

const WIDTHS = { Desktop: "100%", Phone: "390px" }
type Width = keyof typeof WIDTHS

/** The website next to the editor, showing the saved draft. */
export default function PreviewPane({
  type,
  id,
  version,
  title,
  fields,
  onClose,
}: {
  type: string
  /** Undefined for a singleton. */
  id: string | undefined
  version: number
  title: string
  /** The fields of the type, for what they are called. */
  fields: EntityDef["fields"]
  onClose(): void
}) {
  const { preview, element, heard, onLoad, reload } = usePreview({ type, id, version })
  const [width, setWidth] = useState<Width>("Desktop")
  const name = useId()
  const shown = preview.kind === "shown" ? preview : null
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-solid border-line px-3 py-2">
        <div role="radiogroup" aria-label="Width" className="flex rounded-sm bg-surface-2 p-0.5 ring-1 ring-inset ring-line">
          {(Object.keys(WIDTHS) as Width[]).map((value) => (
            <label
              key={value}
              className="flex h-ctl-sm items-center rounded-sm px-2 text-sm text-muted has-checked:bg-surface has-checked:font-semibold has-checked:text-text has-checked:ring-1 has-checked:ring-inset has-checked:ring-line has-focus-visible:outline-solid has-focus-visible:outline-(length:--focus-w) has-focus-visible:outline-focus"
            >
              <input type="radio" name={name} value={value} checked={width === value} onChange={() => setWidth(value)} className="sr-only" />
              {value}
            </label>
          ))}
        </div>
        <span className="flex-1" />
        <Key size="sm" variant="ghost" icon={<ArrowClockwiseIcon className="size-4" />} aria-label="Reload preview" title="Reload" onClick={reload} />
        {shown ? (
          <a
            href={shown.url}
            target="_blank"
            rel="noreferrer"
            aria-label="Open in a new tab"
            title="Open in a new tab"
            className="grid h-ctl-sm w-ctl-sm place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
          >
            <ArrowSquareOutIcon aria-hidden="true" className="size-4" />
          </a>
        ) : null}
        <Key size="sm" variant="ghost" icon={<XIcon className="size-4" />} aria-label="Close preview" title="Close" onClick={onClose} />
      </div>
      <div className="flex flex-wrap gap-x-3 px-3 py-1.5 text-sm text-muted">
        <p>Shows all drafts, also of other entries.</p>
        {shown && !heard ? <p>Stays empty? Your website may not allow being shown here.</p> : null}
      </div>
      <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-surface-2">
        {shown ? (
          <iframe
            key={shown.count}
            ref={element}
            src={shown.src}
            title={`Preview of ${title}`}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            onLoad={onLoad}
            style={{ width: WIDTHS[width] }}
            className="h-full max-w-full shrink-0 border-0 bg-surface"
          />
        ) : (
          <div className="flex-1 p-pad">
            {preview.kind === "problem" ? (
              <PreviewProblem problem={preview.problem} fields={fields} onRetry={reload} />
            ) : (
              <p role="status" className="text-muted">
                Loading preview
              </p>
            )}
          </div>
        )}
      </div>
    </>
  )
}
