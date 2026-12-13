import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState, type FormEvent } from "react"
import type { Role } from "../api/content.ts"
import { createInvite, invitesQuery, removeInvite, type Invite } from "../api/settings.ts"
import { Confirm } from "../components/Confirm.tsx"
import { Key } from "../components/Key.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Select } from "../components/ui/select.tsx"
import { formatDay } from "../format/updated.ts"
import { ShowOnce } from "./ShowOnce.tsx"
import { cell, headCell, messageOf, roles, useFocusBack } from "./shared.ts"

/** What is open above the list: nothing, the question, or the link that was just made. */
type Panel = { step: "closed" } | { step: "asking" } | { step: "made"; link: string; expiresAt: string }

const roleName = (role: Role) => roles.find((each) => each.value === role)?.label ?? role

/** Invites that have not been used or expired. Owners make one, send its link once, and can revoke it. */
export function InviteSettings() {
  const queryClient = useQueryClient()
  const invites = useQuery(invitesQuery)
  const [panel, setPanel] = useState<Panel>({ step: "closed" })
  const [role, setRole] = useState<Role>("editor")
  const [revoking, setRevoking] = useState<Invite | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inviteButton = useFocusBack<HTMLButtonElement>(panel.step !== "closed")

  const settle = () => queryClient.invalidateQueries({ queryKey: invitesQuery.queryKey })
  const make = useMutation({
    mutationFn: createInvite,
    // The result holds what is shown once. It leaves the cache as soon as nothing shows it, even without Done.
    gcTime: 0,
    onMutate: () => setError(null),
    onSuccess: ({ invite, link }) => setPanel({ step: "made", link, expiresAt: invite.expiresAt }),
    onError: (failure) => setError(messageOf(failure)),
    onSettled: settle,
  })
  const revoke = useMutation({
    mutationFn: removeInvite,
    onMutate: () => setError(null),
    onError: (failure) => setError(messageOf(failure)),
    onSettled: () => {
      setRevoking(null)
      return settle()
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    make.mutate(role)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Invites</h2>
        {panel.step === "closed" ? (
          <Key
            ref={inviteButton}
            variant="primary"
            onClick={() => {
              setError(null)
              setPanel({ step: "asking" })
            }}
          >
            Invite someone
          </Key>
        ) : null}
      </div>

      {panel.step === "asking" ? (
        <Form onSubmit={submit} aria-label="New invite" className="max-w-md rounded-md border border-solid border-line p-3">
          <Field label="Role">
            <Select value={role} onChange={(event) => setRole(event.target.value as Role)} autoFocus>
              {roles.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex gap-2">
            <Key type="submit" variant="primary" disabled={make.isPending}>
              Create invite
            </Key>
            <Key onClick={() => setPanel({ step: "closed" })}>Cancel</Key>
          </div>
        </Form>
      ) : null}
      {panel.step === "made" ? (
        <section aria-label="New invite" className="flex max-w-xl flex-col gap-3 rounded-md border border-solid border-line p-3">
          <ShowOnce
            label="Invite link"
            value={panel.link}
            note={`Send this link to the person you're inviting. It works once and expires on ${formatDay(panel.expiresAt)}. It can't be shown again.`}
          />
          <div>
            <Key
              onClick={() => {
                // The code is dropped from memory, not only from the screen.
                make.reset()
                setPanel({ step: "closed" })
              }}
            >
              Done
            </Key>
          </div>
        </section>
      ) : null}

      <FormError>{error ?? (invites.isError ? messageOf(invites.error) : undefined)}</FormError>
      {invites.data ? (
        invites.data.length === 0 ? (
          <p className="text-muted">No open invites.</p>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th scope="col" className={headCell}>
                  Role
                </th>
                <th scope="col" className={headCell}>
                  Created
                </th>
                <th scope="col" className={headCell}>
                  Expires
                </th>
                <th scope="col" className={headCell}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {invites.data.map((invite) => (
                <tr key={invite.id}>
                  <td className={`${cell} font-semibold`}>{roleName(invite.role)}</td>
                  <td className={`${cell} text-muted`}>
                    <time dateTime={invite.createdAt}>{formatDay(invite.createdAt)}</time>
                  </td>
                  <td className={`${cell} text-muted`}>
                    <time dateTime={invite.expiresAt}>{formatDay(invite.expiresAt)}</time>
                  </td>
                  <td className={`${cell} text-right`}>
                    <Key size="sm" variant="danger" aria-label={`Revoke ${invite.role} invite created ${formatDay(invite.createdAt)}`} onClick={() => setRevoking(invite)}>
                      Revoke
                    </Key>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : invites.isPending ? (
        <p className="text-muted">Loading invites</p>
      ) : null}
      {revoking ? (
        <Confirm
          title={`Revoke this ${revoking.role} invite? The link stops working.`}
          action="Revoke"
          danger
          busy={revoke.isPending}
          onConfirm={() => revoke.mutate(revoking.id)}
          onCancel={() => setRevoking(null)}
        />
      ) : null}
    </div>
  )
}
