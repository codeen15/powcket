import { useQueryClient } from "@tanstack/react-query"
import { Link, createRoute, useRouter } from "@tanstack/react-router"
import { useState, type FormEvent } from "react"
import { ApiFailure } from "../api/client.ts"
import { login } from "../api/content.ts"
import { authQuery } from "../api/queries.ts"
import { AuthShell } from "../components/AuthShell.tsx"
import { Key } from "../components/Key.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { rootRoute } from "./root.tsx"

/** Only a place inside the admin may follow a login. Anything else could send a visitor to another site. */
export function safeNext(next: string | undefined): string | null {
  return next?.startsWith("/admin/") ? next : null
}

export const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: (search: Record<string, unknown>): { next?: string } => ({
    next: typeof search.next === "string" ? search.next : undefined,
  }),
  component: Login,
})

function Login() {
  const { auth } = loginRoute.useRouteContext()
  const { next } = loginRoute.useSearch()
  const router = useRouter()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError(null)
    try {
      const user = await login(String(form.get("email")), String(form.get("password")))
      queryClient.setQueryData(authQuery.queryKey, { needsSetup: false, user })
      const target = safeNext(next)
      if (target) router.history.push(target)
      else await router.navigate({ to: "/", replace: true })
    } catch (failure) {
      setError(failure instanceof ApiFailure ? failure.message : "Could not log in")
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Log in">
      {auth.needsSetup ? (
        <p className="rounded-sm border border-solid border-line bg-surface-2 p-2 text-sm">
          This server has no owner yet. Find the setup code in the terminal where powcket is running, then{" "}
          <Link to="/join" className="font-semibold text-accent-text underline">
            join
          </Link>
          .
        </p>
      ) : null}
      <Form onSubmit={submit}>
        <FormError>{error}</FormError>
        <Field label="Email">
          <Input name="email" type="email" autoComplete="username" required autoFocus />
        </Field>
        <Field label="Password">
          <Input name="password" type="password" autoComplete="current-password" required />
        </Field>
        <Key type="submit" variant="primary" disabled={busy}>
          Log in
        </Key>
      </Form>
    </AuthShell>
  )
}
