import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { ApiFailure } from "../api/client.ts"
import { filesSettingsQuery, saveFilesUrl, type FilesSettings } from "../api/settings.ts"
import { Key } from "../components/Key.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { messageOf } from "./shared.ts"

/** Where files are served from and kept. Owners choose the domain here, and the storage when they start the server. */
export function FileSettings() {
  const settings = useQuery(filesSettingsQuery)
  return (
    <div className="flex max-w-120 flex-col gap-6">
      <h2 className="text-lg font-semibold">Files</h2>
      {settings.data ? (
        <>
          <Domain settings={settings.data} />
          <div className="flex flex-col gap-1">
            <h3 className="font-semibold">Storage</h3>
            <p className="font-mono text-sm wrap-anywhere">{settings.data.storage.label}</p>
            {settings.data.storage.problem !== null ? (
              <p role="alert" className="text-sm text-danger">{`Files can't be stored: ${settings.data.storage.problem}`}</p>
            ) : null}
            <p className="text-sm text-muted">Set with --files when powcket starts.</p>
          </div>
        </>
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

function Domain({ settings }: { settings: FilesSettings }) {
  const queryClient = useQueryClient()
  const [text, setText] = useState(settings.url ?? "")
  const button = useRef<HTMLButtonElement>(null)
  const save = useMutation({
    mutationFn: saveFilesUrl,
    onSuccess: (saved) => {
      setText(saved.url ?? "")
      queryClient.setQueryData(filesSettingsQuery.queryKey, saved)
      // They hold addresses on the old domain.
      void queryClient.invalidateQueries({ queryKey: ["files"] })
      void queryClient.invalidateQueries({ queryKey: ["file"] })
    },
  })
  function send(force: boolean) {
    if (!save.isPending) save.mutate({ url: text.trim() === "" ? null : text.trim(), ...(force && { force }) })
  }

  const failure = save.error
  const unreachable = failure instanceof ApiFailure && failure.code === "unreachable_domain"
  const issue = failure instanceof ApiFailure ? failure.issues.find(({ path }) => path === "url")?.message : undefined
  return (
    <Form
      onSubmit={(event) => {
        event.preventDefault()
        send(false)
      }}
    >
      {unreachable ? (
        <FormError>
          powcket didn't answer at this address. Check the domain's DNS and proxy. Some networks don't let a server reach its own public address, so this can
          also happen when the domain works.
        </FormError>
      ) : (
        <FormError>{failure && !issue ? messageOf(failure) : undefined}</FormError>
      )}
      <Field
        label="Files domain"
        hint={`Point this domain at powcket, or at a CDN in front of it, before you save. Leave it empty to use ${settings.defaultUrl}.`}
        error={issue}
      >
        <Input
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://assets.example.com"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            save.reset() // what was said is about the old text
          }}
        />
      </Field>
      <div className="flex gap-2">
        <Key ref={button} type="submit" variant="primary">
          {save.isPending ? "Checking…" : "Check and save"}
        </Key>
        {unreachable ? (
          <Key
            onClick={() => {
              button.current?.focus() // this one goes away
              send(true)
            }}
          >
            Save anyway
          </Key>
        ) : null}
      </div>
      <p role="status" className="text-sm">
        {save.isSuccess
          ? `Saved. New links use ${save.data.url ?? save.data.defaultUrl}. Old links keep working as long as their domain points to powcket. Rebuild static websites to use the new address.`
          : null}
      </p>
    </Form>
  )
}
