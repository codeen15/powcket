import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState, type FormEvent } from "react"
import { ApiFailure } from "../api/client.ts"
import { createToken, removeToken, tokensQuery, type Scope, type Token } from "../api/settings.ts"
import { Confirm } from "../components/Confirm.tsx"
import { Key } from "../components/Key.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { formatDay } from "../format/updated.ts"
import { ShowOnce } from "./ShowOnce.tsx"
import { cell, headCell, messageOf, useFocusBack } from "./shared.ts"

const scopes: { value: Scope; name: string; says: string }[] = [
  { value: "read", name: "Read", says: ": published content, for a website." },
  { value: "drafts", name: "Drafts", says: ": also unpublished drafts, for previews and powcket pull." },
  { value: "write", name: "Write", says: ": also create, change and delete content, for scripts and imports." },
]
const scopeName = (scope: Scope) => scopes.find((each) => each.value === scope)?.name ?? scope

/** What is open above the list: nothing, the questions, or the secret that was just made. */
type Panel = { step: "closed" } | { step: "asking" } | { step: "made"; secret: string }

/** API tokens. Owners make one, copy its secret once, and remove it when it is no longer wanted. */
export function TokenSettings() {
  const queryClient = useQueryClient()
  const tokens = useQuery(tokensQuery)
  const [panel, setPanel] = useState<Panel>({ step: "closed" })
  const [name, setName] = useState("")
  const [scope, setScope] = useState<Scope>("read")
  const [removing, setRemoving] = useState<Token | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nameIssue, setNameIssue] = useState<string | undefined>()
  const newButton = useFocusBack<HTMLButtonElement>(panel.step !== "closed")

  const settle = () => queryClient.invalidateQueries({ queryKey: tokensQuery.queryKey })
  const make = useMutation({
    mutationFn: createToken,
    // The result holds what is shown once. It leaves the cache as soon as nothing shows it, even without Done.
    gcTime: 0,
    onMutate: () => {
      setError(null)
      setNameIssue(undefined)
    },
    onSuccess: ({ secret }) => setPanel({ step: "made", secret }),
    onError: (failure) => {
      const issue = failure instanceof ApiFailure ? failure.issues.find((each) => each.path === "name") : undefined
      if (issue) setNameIssue(issue.message)
      else setError(messageOf(failure))
    },
    onSettled: settle,
  })
  const remove = useMutation({
    mutationFn: removeToken,
    onMutate: () => setError(null),
    onError: (failure) => setError(messageOf(failure)),
    onSettled: () => {
      setRemoving(null)
      return settle()
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    make.mutate({ name: name.trim(), scope })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Tokens</h2>
        {panel.step === "closed" ? (
          <Key
            ref={newButton}
            variant="primary"
            onClick={() => {
              setError(null)
              setNameIssue(undefined)
              setName("")
              setScope("read")
              setPanel({ step: "asking" })
            }}
          >
            New token
          </Key>
        ) : null}
      </div>

      {panel.step === "asking" ? (
        <Form onSubmit={submit} aria-label="New token" className="max-w-md rounded-md border border-solid border-line p-3">
          <FormError>{error ?? undefined}</FormError>
          <Field label="Name" hint="What it is for, such as the website that uses it." error={nameIssue}>
            <Input value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" autoFocus />
          </Field>
          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="mb-1 text-sm font-semibold text-text">Scope</legend>
            {scopes.map(({ value, name: scopeLabel, says }) => (
              <label key={value} className="flex items-start gap-2">
                <input type="radio" name="scope" value={value} checked={scope === value} onChange={() => setScope(value)} className="mt-1 size-4 accent-accent" />
                <span>
                  <span className="font-semibold">{scopeLabel}</span>
                  {says}
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex gap-2">
            <Key type="submit" variant="primary" disabled={make.isPending}>
              Create token
            </Key>
            <Key onClick={() => setPanel({ step: "closed" })}>Cancel</Key>
          </div>
        </Form>
      ) : null}
      {panel.step === "made" ? (
        <section aria-label="New token" className="flex max-w-xl flex-col gap-3 rounded-md border border-solid border-line p-3">
          <ShowOnce label="Token" value={panel.secret} note="Copy this token into the place that uses it. It can't be shown again." />
          <div>
            <Key
              onClick={() => {
                // The secret is dropped from memory, not only from the screen.
                make.reset()
                setPanel({ step: "closed" })
              }}
            >
              Done
            </Key>
          </div>
        </section>
      ) : null}

      <FormError>{panel.step === "asking" ? undefined : (error ?? (tokens.isError ? messageOf(tokens.error) : undefined))}</FormError>
      {tokens.data ? (
        tokens.data.length === 0 ? (
          <p className="text-muted">No tokens yet.</p>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th scope="col" className={headCell}>
                  Name
                </th>
                <th scope="col" className={headCell}>
                  Scope
                </th>
                <th scope="col" className={headCell}>
                  Ending
                </th>
                <th scope="col" className={headCell}>
                  Created
                </th>
                <th scope="col" className={headCell}>
                  Last used
                </th>
                <th scope="col" className={headCell}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tokens.data.map((token) => (
                <tr key={token.id}>
                  <td className={`${cell} font-semibold`}>{token.name}</td>
                  <td className={cell}>{scopeName(token.scope)}</td>
                  <td className={`${cell} font-mono text-muted`}>…{token.ending}</td>
                  <td className={`${cell} text-muted`}>
                    <time dateTime={token.createdAt}>{formatDay(token.createdAt)}</time>
                  </td>
                  <td className={`${cell} text-muted`}>
                    {token.lastUsedAt ? <time dateTime={token.lastUsedAt}>{formatDay(token.lastUsedAt)}</time> : "Never"}
                  </td>
                  <td className={`${cell} text-right`}>
                    <Key size="sm" variant="danger" aria-label={`Remove ${token.name}`} onClick={() => setRemoving(token)}>
                      Remove
                    </Key>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : tokens.isPending ? (
        <p className="text-muted">Loading tokens</p>
      ) : null}
      {removing ? (
        <Confirm
          title={`Remove ${removing.name}? Anything that uses it stops working.`}
          action="Remove"
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(removing.id)}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
    </div>
  )
}
