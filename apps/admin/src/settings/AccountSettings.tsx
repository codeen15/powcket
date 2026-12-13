import { useQueryClient } from "@tanstack/react-query"
import { useRouter, useRouteContext } from "@tanstack/react-router"
import { useRef, useState, type FormEvent } from "react"
import { ApiFailure } from "../api/client.ts"
import { authQuery } from "../api/queries.ts"
import { updateAccount } from "../api/settings.ts"
import { Key } from "../components/Key.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"

const failureOf = (error: unknown) => (error instanceof ApiFailure ? error : new ApiFailure("unexpected", 0, "Could not save"))
const text = (form: FormData, name: string) => String(form.get(name) ?? "")

/** The logged-in person's own name and password. Everyone can reach it. */
export function AccountSettings() {
  const { auth } = useRouteContext({ from: "/shell/settings/account" })
  const user = auth.user
  const router = useRouter()
  const queryClient = useQueryClient()

  const [nameFailure, setNameFailure] = useState<ApiFailure | null>(null)
  const [nameSaved, setNameSaved] = useState(false)
  const [nameBusy, setNameBusy] = useState(false)

  const [passwordFailure, setPasswordFailure] = useState<ApiFailure | null>(null)
  const [mismatch, setMismatch] = useState(false)
  const [passwordChanged, setPasswordChanged] = useState(false)
  const [passwordBusy, setPasswordBusy] = useState(false)
  const passwordForm = useRef<HTMLFormElement>(null)

  if (!user) return null
  const issue = (failure: ApiFailure | null, name: string) => failure?.issues.find((i) => i.path === name)?.message

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNameBusy(true)
    setNameFailure(null)
    setNameSaved(false)
    try {
      const saved = await updateAccount({ name: text(new FormData(event.currentTarget), "name") })
      // The sidebar and the account menu show the name from the same cache.
      queryClient.setQueryData(authQuery.queryKey, { needsSetup: false, user: saved })
      await router.invalidate()
      setNameSaved(true)
    } catch (error) {
      setNameFailure(failureOf(error))
    }
    setNameBusy(false)
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setPasswordFailure(null)
    setPasswordChanged(false)
    // Two different passwords can't both be what was meant, so nothing is sent.
    const different = text(form, "password") !== text(form, "again")
    setMismatch(different)
    if (different) return
    setPasswordBusy(true)
    try {
      await updateAccount({ password: text(form, "password"), currentPassword: text(form, "currentPassword") })
      passwordForm.current?.reset()
      setPasswordChanged(true)
    } catch (error) {
      setPasswordFailure(failureOf(error))
    }
    setPasswordBusy(false)
  }

  return (
    <div className="flex max-w-md flex-col gap-6">
      <h2 className="text-lg font-semibold">Your account</h2>
      {/* Typing again means "Saved" no longer describes what is in the box. */}
      <Form onSubmit={saveName} onInput={() => setNameSaved(false)}>
        <FormError>{nameFailure && !nameFailure.issues.length ? nameFailure.message : undefined}</FormError>
        <p className="text-sm text-muted">{user.email}</p>
        <Field label="Name" error={issue(nameFailure, "name")}>
          <Input name="name" defaultValue={user.name} autoComplete="name" required />
        </Field>
        <div className="flex items-center gap-3">
          <Key type="submit" variant="primary" disabled={nameBusy}>
            Save name
          </Key>
          {/* Always on the page, so the words are read out when they appear. */}
          <p role="status" className="text-sm text-muted">
            {nameSaved ? "Saved" : ""}
          </p>
        </div>
      </Form>

      <Form ref={passwordForm} onSubmit={changePassword} onInput={() => setPasswordChanged(false)}>
        <h3 className="font-semibold">Password</h3>
        <FormError>{passwordFailure && !passwordFailure.issues.length ? passwordFailure.message : undefined}</FormError>
        <Field label="Current password" error={issue(passwordFailure, "currentPassword")}>
          <Input name="currentPassword" type="password" autoComplete="current-password" required />
        </Field>
        <Field label="New password" error={issue(passwordFailure, "password")}>
          <Input name="password" type="password" autoComplete="new-password" required />
        </Field>
        <Field label="New password again" error={mismatch ? "The two passwords don't match" : undefined}>
          <Input name="again" type="password" autoComplete="new-password" required />
        </Field>
        <div className="flex items-center gap-3">
          <Key type="submit" variant="primary" disabled={passwordBusy}>
            Change password
          </Key>
          <p role="status" className="text-sm text-muted">
            {passwordChanged ? "Password changed" : ""}
          </p>
        </div>
      </Form>
    </div>
  )
}
