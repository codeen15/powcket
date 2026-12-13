import type { Context } from "hono"
import { deleteCookie, setCookie } from "hono/cookie"
import { SESSION_DAYS, type Auth } from "../auth/auth.ts"
import { LIMIT_WINDOW_MS, type Limiter } from "../auth/limiter.ts"
import { hashSecret } from "../auth/secrets.ts"
import { joinLink } from "../cli/output.ts"
import { ApiError } from "../errors.ts"
import { bodyOf, idOf, SESSION_COOKIE, sessionOf, visitorOf, type AddRoute, type Env } from "./access.ts"

const TRIES_PER_EMAIL = 10
const TRIES_PER_VISITOR = 100

export type AuthRouteOptions = {
  auth: Auth
  limiter: Limiter
  publicUrl?: string | undefined
  trustProxy?: boolean | undefined
}

export function addAuthRoutes(route: AddRoute, { auth, limiter, publicUrl, trustProxy = false }: AuthRouteOptions): void {
  const cookie = {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: publicUrl !== undefined && new URL(publicUrl).protocol === "https:",
  } as const
  const remember = (c: Context<Env>, session: string) =>
    setCookie(c, SESSION_COOKIE, session, { ...cookie, maxAge: SESSION_DAYS * 24 * 60 * 60 })

  const take = (c: Context<Env>, key: string, limit: number) => {
    if (limiter.take(key, limit)) return
    c.header("Retry-After", String(LIMIT_WINDOW_MS / 1000))
    throw new ApiError("rate_limited", "Too many tries. Wait 15 minutes and try again.")
  }
  /** Counts a try to log in or join. Returns the key for this visitor and email. */
  const takeTry = (c: Context<Env>, email: unknown): string => {
    const visitor = visitorOf(c, trustProxy)
    take(c, `visitor ${visitor}`, TRIES_PER_VISITOR)
    const key = `email ${visitor} ${hashSecret(String(email).trim().toLowerCase())}`
    if (typeof email === "string") take(c, key, TRIES_PER_EMAIL)
    return key
  }

  route("GET", "/api/auth", "open", async (c) => {
    const session = sessionOf(c)
    const user = session === undefined ? null : await auth.userForSession(session)
    // The session was just extended, so the browser has to keep its cookie longer too.
    if (user) remember(c, session!)
    return c.json({ data: { needsSetup: user === null && (await auth.needsSetup()), user } })
  })
  route("POST", "/api/auth/join", "open", async (c) => {
    const input = (await bodyOf(c)) as any
    takeTry(c, input?.email)
    const { user, session } = await auth.join(input)
    remember(c, session)
    return c.json({ data: user }, 201)
  })
  route("POST", "/api/auth/login", "open", async (c) => {
    const { email, password } = ((await bodyOf(c)) ?? {}) as { email?: unknown; password?: unknown }
    const key = takeTry(c, email)
    if (typeof email !== "string" || typeof password !== "string")
      throw new ApiError("invalid", 'Send an "email" and a "password"')
    const result = await auth.login(email, password)
    if (!result) throw new ApiError("unauthorized", "The email or the password is wrong")
    limiter.clear(key)
    remember(c, result.session)
    return c.json({ data: result.user })
  })
  route("POST", "/api/auth/logout", "open", async (c) => {
    const session = sessionOf(c)
    if (session !== undefined) await auth.logout(session)
    deleteCookie(c, SESSION_COOKIE, cookie)
    return c.json({ data: null })
  })
  route("PATCH", "/api/auth/me", "account", async (c) => {
    const { id } = c.get("access")
    const change = (await bodyOf(c)) as any
    // Someone who got hold of a session shouldn't be able to guess the password with it.
    if (change?.password !== undefined) take(c, `password ${id}`, TRIES_PER_EMAIL)
    return c.json({ data: await auth.updateAccount(id, sessionOf(c)!, change) })
  })

  route("GET", "/api/users", "manage", async (c) => c.json({ data: await auth.listUsers() }))
  route("PATCH", "/api/users/:id", "manage", async (c) => {
    const id = idOf(c, "user")
    return c.json({ data: await auth.setRole(id, await roleIn(c)) })
  })
  route("DELETE", "/api/users/:id", "manage", async (c) => {
    await auth.removeUser(idOf(c, "user"))
    return c.json({ data: null })
  })

  route("GET", "/api/invites", "manage", async (c) => c.json({ data: await auth.listInvites() }))
  route("POST", "/api/invites", "manage", async (c) => {
    const created = await auth.createInvite(await roleIn(c), c.get("access").id)
    // The admin shows the link, so the server, which knows its public address, is the one to make it.
    return c.json({ data: { ...created, link: joinLink(publicUrl ?? new URL(c.req.url).origin, created.code) } }, 201)
  })
  route("DELETE", "/api/invites/:id", "manage", async (c) => {
    await auth.removeInvite(idOf(c, "invite"))
    return c.json({ data: null })
  })

  route("GET", "/api/tokens", "manage", async (c) => c.json({ data: await auth.listTokens() }))
  route("POST", "/api/tokens", "manage", async (c) =>
    c.json({ data: await auth.createToken((await bodyOf(c)) as any) }, 201),
  )
  route("DELETE", "/api/tokens/:id", "manage", async (c) => {
    await auth.removeToken(idOf(c, "token"))
    return c.json({ data: null })
  })
}

/** Not checked here, because `Auth` does that. */
const roleIn = async (c: Context<Env>) => ((await bodyOf(c)) as any)?.role
