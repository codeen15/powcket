import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useId, useState, type FormEvent } from "react"
import { ApiFailure } from "../api/client.ts"
import {
  changeWebhook,
  createWebhook,
  removeWebhook,
  renewWebhookSecret,
  retryWebhook,
  testWebhook,
  webhooksQuery,
  type Webhook,
} from "../api/settings.ts"
import { Confirm } from "../components/Confirm.tsx"
import { Key } from "../components/Key.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { Switch } from "../components/ui/switch.tsx"
import { formatTime, formatUntil, formatUpdated } from "../format/updated.ts"
import { ShowOnce } from "./ShowOnce.tsx"
import { messageOf, useFocusBack } from "./shared.ts"

const MAX_NAME = 60
/** How long it stays worth knowing that events were dropped. */
const DROPPED_FOR = 30 * 24 * 60 * 60 * 1000

const useRefresh = () => {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: webhooksQuery.queryKey })
}

/** Who hears about changes on the live site. */
export function WebhookSettings() {
  const webhooks = useQuery(webhooksQuery)
  const refresh = useRefresh()
  const [adding, setAdding] = useState(false)
  const addButton = useFocusBack<HTMLButtonElement>(adding)
  // The result holds what is shown once. It leaves the cache as soon as nothing shows it, even without Done.
  const add = useMutation({ mutationFn: createWebhook, gcTime: 0, onSettled: refresh })

  function close() {
    add.reset() // the secret is dropped from memory, not only from the screen
    setAdding(false)
  }

  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Webhooks</h2>
        {adding ? null : (
          <Key ref={addButton} variant="primary" onClick={() => setAdding(true)}>
            Add webhook
          </Key>
        )}
      </div>
      <p className="text-muted">powcket calls these addresses when something changes on the live site, such as to rebuild your website. Drafts don't count.</p>

      {adding && add.data ? (
        <MadeSecret name={add.data.webhook.name} secret={add.data.secret} onDone={close} />
      ) : adding ? (
        <WebhookForm label="New webhook" action="Add" busy={add.isPending} failure={add.error} onSubmit={({ name, url }) => add.mutate({ name, url })} onCancel={close} />
      ) : null}

      {webhooks.isError && !webhooks.data ? <FormError>{messageOf(webhooks.error)}</FormError> : null}
      {webhooks.data?.length === 0 && !adding ? <p>No webhooks yet. Add one to tell your website when content changes.</p> : null}
      {webhooks.data && webhooks.data.length > 0 ? (
        <ul className="flex flex-col">
          {webhooks.data.map((webhook) => (
            <Row key={webhook.id} webhook={webhook} />
          ))}
        </ul>
      ) : webhooks.isPending ? (
        <p role="status" className="text-muted">
          Loading webhooks
        </p>
      ) : null}
    </div>
  )
}

function Row({ webhook }: { webhook: Webhook }) {
  const { id, name, url } = webhook
  const refresh = useRefresh()
  const heading = useId()
  const [editing, setEditing] = useState(false)
  const [asking, setAsking] = useState<"secret" | "delete" | null>(null)
  const editButton = useFocusBack<HTMLButtonElement>(editing)

  const change = useMutation({ mutationFn: changeWebhook, onSuccess: refresh })
  const renew = useMutation({ mutationFn: renewWebhookSecret, gcTime: 0, onSettled: () => setAsking(null) })
  const remove = useMutation({ mutationFn: removeWebhook, onSettled: () => (setAsking(null), refresh()) })
  const test = useMutation({ mutationFn: testWebhook })
  const retry = useMutation({ mutationFn: retryWebhook, onSettled: refresh })
  const failure = renew.error ?? remove.error ?? test.error ?? retry.error

  /** What was said before is about something else now. */
  function forget() {
    for (const each of [change, renew, remove, test, retry]) each.reset()
  }
  function close() {
    forget()
    setEditing(false)
  }

  return (
    <li aria-labelledby={heading} className="flex flex-col gap-1.5 border-t border-solid border-line py-3">
      {editing && renew.data ? (
        <MadeSecret name={name} secret={renew.data.secret} onDone={close} />
      ) : editing ? (
        <WebhookForm
          label={`Edit ${name}`}
          action="Save"
          webhook={webhook}
          busy={change.isPending}
          failure={change.error ?? renew.error}
          onSubmit={(values) => change.mutate({ id, ...values }, { onSuccess: close })}
          onCancel={close}
          onNewSecret={() => setAsking("secret")}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={heading} className="font-semibold">
              {name}
            </h3>
            <code className="min-w-0 flex-1 truncate text-sm text-muted" title={url}>
              {url}
            </code>
            {webhook.failingSince !== null && webhook.enabled && !webhook.skipped ? (
              <Key
                size="sm"
                aria-label={`Try now: ${name}`}
                disabled={retry.isPending}
                onClick={() => {
                  forget()
                  retry.mutate(id)
                }}
              >
                {retry.isPending ? "Trying…" : "Try now"}
              </Key>
            ) : null}
            <Key
              size="sm"
              aria-label={`Send test to ${name}`}
              disabled={test.isPending}
              onClick={() => {
                forget()
                test.mutate(id)
              }}
            >
              {test.isPending ? "Sending…" : "Send test"}
            </Key>
            <Key
              ref={editButton}
              size="sm"
              aria-label={`Edit ${name}`}
              onClick={() => {
                forget()
                setEditing(true)
              }}
            >
              Edit
            </Key>
            <Key size="sm" variant="danger" aria-label={`Delete ${name}`} onClick={() => setAsking("delete")}>
              Delete
            </Key>
          </div>
          <p className={webhook.failingSince !== null && webhook.enabled && !webhook.skipped ? "text-danger" : "text-muted"}>{statusWords(webhook)}</p>
          <p role="status" className="text-sm empty:hidden">
            {test.data ? (test.data.problem === null ? "The test arrived." : `The test failed: ${test.data.problem}.`) : null}
          </p>
          <FormError>{failure ? messageOf(failure) : undefined}</FormError>
        </>
      )}
      {asking === "secret" ? (
        <Confirm
          title={`Make a new secret for ${name}?`}
          body="Your website refuses webhooks until it has the new secret."
          action="Make a new secret"
          danger
          busy={renew.isPending}
          onConfirm={() => renew.mutate(id)}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      {asking === "delete" ? (
        <Confirm
          title={`Delete ${name}?`}
          body="It won't be called any more, and what is waiting for it isn't sent."
          action="Delete"
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(id)}
          onCancel={() => setAsking(null)}
        />
      ) : null}
    </li>
  )
}

/** The questions for a new webhook, or with `webhook` for one that exists. */
function WebhookForm({
  label,
  action,
  webhook,
  busy,
  failure,
  onSubmit,
  onCancel,
  onNewSecret,
}: {
  label: string
  action: string
  webhook?: Webhook
  busy: boolean
  failure: Error | null
  onSubmit(values: { name: string; url: string; enabled: boolean }): void
  onCancel(): void
  onNewSecret?(): void
}) {
  const [name, setName] = useState(webhook?.name ?? "")
  const [url, setUrl] = useState(webhook?.url ?? "")
  const [enabled, setEnabled] = useState(webhook?.enabled ?? true)
  const issues = failure instanceof ApiFailure ? failure.issues : []
  const issueAt = (path: string) => issues.find((issue) => issue.path === path)?.message

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!busy) onSubmit({ name: name.trim(), url: url.trim(), enabled })
  }
  return (
    <Form onSubmit={submit} aria-label={label} className="max-w-xl rounded-md border border-solid border-line p-3">
      <FormError>{failure && issues.length === 0 ? messageOf(failure) : undefined}</FormError>
      <Field label="Name" hint="What it is for, such as the website it rebuilds." error={issueAt("name")}>
        <Input value={name} maxLength={MAX_NAME} autoComplete="off" autoFocus onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="Address" hint="powcket sends a POST request here." error={issueAt("url")}>
        <Input value={url} inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://www.example.com/webhook" className="font-mono" onChange={(event) => setUrl(event.target.value)} />
      </Field>
      {webhook ? (
        <Field label="On" hint="While it is off, nothing is kept for it.">
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </Field>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Key type="submit" variant="primary" disabled={busy}>
          {action}
        </Key>
        <Key onClick={onCancel}>Cancel</Key>
        {onNewSecret ? (
          <Key className="ml-auto" onClick={onNewSecret}>
            New secret
          </Key>
        ) : null}
      </div>
    </Form>
  )
}

function MadeSecret({ name, secret, onDone }: { name: string; secret: string; onDone(): void }) {
  return (
    <section aria-label={`Secret of ${name}`} className="flex max-w-xl flex-col gap-3 rounded-md border border-solid border-line p-3">
      <ShowOnce label="Secret" value={secret} note="Your website needs this secret to check that a webhook comes from powcket. Copy it now: it can't be shown again." />
      <div>
        <Key onClick={onDone}>Done</Key>
      </div>
    </section>
  )
}

/** How a webhook is doing, in words. */
export function statusWords(webhook: Webhook, now: Date = new Date(), locale?: string): string {
  const { enabled, skipped, failingSince, problem, waiting, nextAttemptAt, lastSentAt, droppedAt } = webhook
  if (!enabled) return "Off."
  if (skipped) return "Not called from powcket dev."
  const words: string[] = []
  if (failingSince !== null) {
    words.push(`Failing since ${formatTime(failingSince, now, locale)}: ${problem}.`)
    words.push(waiting === 0 ? "Nothing is waiting." : waiting === 1 ? "1 event is waiting." : `${waiting} events are waiting.`)
    if (waiting > 0 && nextAttemptAt !== null) words.push(`Next try ${formatUntil(nextAttemptAt, now, locale)}.`)
  } else words.push(lastSentAt === null ? "Nothing sent yet." : `Working. Last sent ${formatUpdated(lastSentAt, now, locale)}.`)
  if (droppedAt !== null && now.getTime() - Date.parse(droppedAt) < DROPPED_FOR) words.push("Some events were dropped after 3 days. Rebuild your website to catch up.")
  return words.join(" ")
}
