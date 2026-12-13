import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouteContext } from "@tanstack/react-router"
import { useState } from "react"
import { ApiFailure } from "../api/client.ts"
import type { Role, User } from "../api/content.ts"
import { removeUser, setRole, usersQuery } from "../api/settings.ts"
import { Confirm } from "../components/Confirm.tsx"
import { Key } from "../components/Key.tsx"
import { FormError } from "../components/ui/form.tsx"
import { Select } from "../components/ui/select.tsx"
import { formatDay } from "../format/updated.ts"

const headCell = "border-b border-solid border-line px-cell pb-1.5 text-left text-sm font-medium text-muted first:pl-0"
const cell = "h-row border-b border-solid border-line-soft px-cell whitespace-nowrap first:pl-0"

const roles: { value: Role; label: string }[] = [
  { value: "owner", label: "Owner" },
  { value: "editor", label: "Editor" },
]

const messageOf = (error: unknown) => (error instanceof ApiFailure ? error.message : "Could not reach the server. Check the connection, then try again.")

/** Everyone who can log in. Owners change roles and remove people here, except for themselves. */
export function TeamSettings() {
  const { auth } = useRouteContext({ from: "/shell/settings/team" })
  const queryClient = useQueryClient()
  const users = useQuery(usersQuery)
  const [removing, setRemoving] = useState<User | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Whatever the outcome, the list is read again, so a select that was refused goes back to the real role.
  const settle = () => queryClient.invalidateQueries({ queryKey: usersQuery.queryKey })
  const change = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) => setRole(id, role),
    onMutate: () => setError(null),
    onError: (failure) => setError(messageOf(failure)),
    onSettled: settle,
  })
  const remove = useMutation({
    mutationFn: (id: string) => removeUser(id),
    onMutate: () => setError(null),
    onError: (failure) => setError(messageOf(failure)),
    onSettled: () => {
      setRemoving(null)
      return settle()
    },
  })

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Team</h2>
      <FormError>{error ?? (users.isError ? messageOf(users.error) : undefined)}</FormError>
      {users.data ? (
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th scope="col" className={headCell}>
                Name
              </th>
              <th scope="col" className={headCell}>
                Email
              </th>
              <th scope="col" className={headCell}>
                Role
              </th>
              <th scope="col" className={headCell}>
                Joined
              </th>
              <th scope="col" className={headCell}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.data.map((person) => {
              const you = person.id === auth.user?.id
              return (
                <tr key={person.id}>
                  <td className={`${cell} font-semibold`}>{person.name}</td>
                  <td className={cell}>{person.email}</td>
                  <td className={cell}>
                    {you ? (
                      <span className="text-muted">You</span>
                    ) : (
                      <Select
                        aria-label={`Role for ${person.name}`}
                        value={person.role}
                        disabled={change.isPending}
                        onChange={(event) => change.mutate({ id: person.id, role: event.target.value as Role })}
                        className="w-auto"
                      >
                        {roles.map(({ value, label }) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    )}
                  </td>
                  <td className={`${cell} text-muted`}>
                    <time dateTime={person.createdAt}>{formatDay(person.createdAt)}</time>
                  </td>
                  <td className={`${cell} text-right`}>
                    {you ? null : (
                      <Key size="sm" variant="danger" aria-label={`Remove ${person.name}`} onClick={() => setRemoving(person)}>
                        Remove
                      </Key>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : users.isPending ? (
        <p className="text-muted">Loading the team</p>
      ) : null}
      {removing ? (
        <Confirm
          title={`Remove ${removing.name}? They can no longer log in. Their saved work stays.`}
          action="Remove"
          danger
          onConfirm={() => remove.mutate(removing.id)}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
    </div>
  )
}
