import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { ApiFailure } from "../api/client.ts"
import { previewSettingsQuery, savePreviewUrl, type PreviewSettings as Settings } from "../api/preview.ts"
import { Key } from "../components/Key.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { messageOf } from "./shared.ts"

/** Where the website runs that entries are previewed on. */
export function PreviewSettings() {
  const settings = useQuery(previewSettingsQuery)
  return (
    <div className="flex max-w-120 flex-col gap-6">
      <h2 className="text-lg font-semibold">Preview</h2>
      {settings.data ? (
        <Website settings={settings.data} />
      ) : settings.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-danger">{messageOf(settings.error)}</p>
          <Key onClick={() => void settings.refetch()}>Try again</Key>
        </div>
      ) : (
        <p role="status" className="text-muted">
          Loading
        </p>
      )}
    </div>
  )
}

function Website({ settings }: { settings: Settings }) {
  const queryClient = useQueryClient()
  const [text, setText] = useState(settings.url ?? "")
  const save = useMutation({
    mutationFn: savePreviewUrl,
    onSuccess: (saved) => {
      setText(saved.url ?? "")
      queryClient.setQueryData(previewSettingsQuery.queryKey, saved)
    },
  })
  const failure = save.error
  const issue = failure instanceof ApiFailure ? failure.issues.find(({ path }) => path === "url")?.message : undefined
  return (
    <Form
      onSubmit={(event) => {
        event.preventDefault()
        if (!save.isPending) save.mutate(text.trim() === "" ? null : text.trim())
      }}
    >
      <FormError>{failure && !issue ? messageOf(failure) : undefined}</FormError>
      <Field
        label="Website address"
        hint="Where your website runs. Entries open there when someone chooses Preview. Which page shows an entry is set for each type in Content types."
        error={issue}
      >
        <Input
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://www.example.com"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            save.reset() // what was said is about the old text
          }}
        />
      </Field>
      <div className="flex">
        <Key type="submit" variant="primary">
          {save.isPending ? "Saving…" : "Save"}
        </Key>
      </div>
      <p role="status" className="text-sm">
        {save.isSuccess
          ? save.data.url === null
            ? "Saved. Without an address, only entries with a complete address can be previewed."
            : `Saved. Preview opens entries at ${save.data.url}.`
          : null}
      </p>
    </Form>
  )
}
