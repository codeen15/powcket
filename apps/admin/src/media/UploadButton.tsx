import { UploadSimpleIcon } from "@phosphor-icons/react/dist/csr/UploadSimple"
import { useRef } from "react"
import { Key, type KeyProps } from "../components/Key.tsx"

/** Opens the system's file dialog, and passes on what was chosen. */
export function UploadButton({ onFiles, multiple = false, children = "Upload", ...props }: Omit<KeyProps, "onClick" | "icon"> & { onFiles(files: File[]): void; multiple?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple={multiple}
        aria-label={multiple ? "Upload files" : "Upload a file"}
        className="hidden"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          event.target.value = "" // so the same file can be chosen again
          if (files.length > 0) onFiles(files)
        }}
      />
      <Key icon={<UploadSimpleIcon className="size-4" />} onClick={() => input.current?.click()} {...props}>
        {children}
      </Key>
    </>
  )
}
