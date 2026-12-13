import { useQueryClient } from "@tanstack/react-query"
import { createRoute, useRouter } from "@tanstack/react-router"
import { useState, type FormEvent } from "react"
import { ApiFailure } from "../api/client.ts"
import { join } from "../api/content.ts"
import { authQuery } from "../api/queries.ts"
import { AuthShell } from "../components/AuthShell.tsx"
import { Key } from "../components/Key.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { rootRoute } from "./root.tsx"

export const joinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/join",
  validateSearch: (search: Record<string, unknown>): { code?: string } => ({
    code: typeof search.code === "string" ? search.code : undefined,
  }),
  component: Join,
})

function Join() {
  const { code } = joinRoute.useSearch()
  const router = useRouter()
  const queryClient = useQueryClient()
  const [failure, setFailure] = useState<ApiFailure | null>(null)
  const [busy, setBusy] = useState(false)
  // What the server said about one field, by the field's name.
  const issue = (name: string) => failure?.issues.find((i) => i.path === name)?.message

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? "")
    setBusy(true)
    setFailure(null)
    try {
      const user = await join({ code: text("code").trim(), email: text("email"), name: text("name"), password: text("password") })
      queryClient.setQueryData(authQuery.queryKey, { needsSetup: false, user })
      await router.navigate({ to: "/", replace: true })
    } catch (error) {
      setFailure(error instanceof ApiFailure ? error : new ApiFailure("unexpected", 0, "Could not join"))
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Join">
      <Form onSubmit={submit}>
        <FormError>{failure?.message}</FormError>
        <Field label="Code" hint="From the terminal where powcket is running, or from the person who invited you." error={issue("code")}>
          <Input name="code" defaultValue={code ?? ""} autoComplete="off" spellCheck={false} required />
        </Field>
        <Field label="Email" error={issue("email")}>
          <Input name="email" type="email" autoComplete="username" required />
        </Field>
        <Field label="Name" error={issue("name")}>
          <Input name="name" autoComplete="name" required />
        </Field>
        <Field label="Password" error={issue("password")}>
          <Input name="password" type="password" autoComplete="new-password" required />
        </Field>
        <Key type="submit" variant="primary" disabled={busy}>
          Join
        </Key>
      </Form>
    </AuthShell>
  )
}
