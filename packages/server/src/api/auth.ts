import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import { SESSION_DAYS, type Auth } from "../auth/auth.ts"
import { DEVICE_COOKIE, deviceMark, isKnownDevice } from "../auth/device.ts"
import { LIMIT_WINDOW_MS, type Limiter } from "../auth/limiter.ts"
import { hashSecret } from "../auth/secrets.ts"
import { joinLink } from "../links.ts"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import { bodyOf, idOf, SESSION_COOKIE, sessionOf, visitorOf, type AddRoute, type Env } from "./access.ts"

const TRIES_PER_EMAIL = 10
const TRIES_PER_VISITOR = 100
/**
 * For an email from every network together, as someone can hold many networks. It is never cleared by logging in,
 * or each login would give them more. Someone who uses it up keeps the account from logging in until it ends.
 */
const TRIES_PER_ACCOUNT = 100

export type AuthRouteOptions = {
  db: Db
  auth: Auth
  limiter: Limiter
  publicUrl?: string | undefined
  trustProxy?: boolean | undefined
}

export function addAuthRoutes(route: AddRoute, { db, auth, limiter, publicUrl, trustProxy = false }: AuthRouteOptions): void {
  const cookie = {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: publicUrl !== undefined && new URL(publicUrl).protocol === "https:",
  } as const
  /** Keeps the session, and marks the browser as one that has logged in to this account. */
  const remember = async (c: Context<Env>, session: string, account?: string) => {
    setCookie(c, SESSION_COOKIE, session, { ...cookie, maxAge: SESSION_DAYS * 24 * 60 * 60 })
    if (account !== undefined) setCookie(c, DEVICE_COOKIE, await deviceMark(db.kysely, account), { ...cookie, maxAge: 365 * 24 * 60 * 60 })
  }

  const take = async (c: Context<Env>, key: string, limit: number) => {
    if (await limiter.take(key, limit)) return
    c.header("Retry-After", String(LIMIT_WINDOW_MS / 1000))
    throw new ApiError("rate_limited", "Too many tries. Wait 15 minutes and try again.")
  }
  /** Counts a try to log in or join. Returns the key for this visitor and email, and the account's. */
  const takeTry = async (c: Context<Env>, email: unknown): Promise<{ key: string; account: string }> => {
    const visitor = visitorOf(c, trustProxy)
    await take(c, `visitor ${visitor}`, TRIES_PER_VISITOR)
    const account = hashSecret(String(email).trim().toLowerCase())
    const key = `email ${visitor} ${account}`
    if (typeof email === "string") {
      // After the visitor's own count, so one network adds at most its 10 to the account's.
      await take(c, key, TRIES_PER_EMAIL)
      if (!(await isKnownDevice(db.kysely, account, getCookie(c, DEVICE_COOKIE)))) await take(c, `account ${account}`, TRIES_PER_ACCOUNT)
    }
    return { key, account }
  }

  route("GET", "/api/auth", "open", async (c) => {
    const session = sessionOf(c)
    const user = session === undefined ? null : await auth.userForSession(session)
    // The session was just extended, so the browser has to keep its cookie longer too.
    if (user) await remember(c, session!)
    return c.json({ data: { needsSetup: user === null && (await auth.needsSetup()), user } })
  })
  route("POST", "/api/auth/join", "open", async (c) => {
    const input = (await bodyOf(c)) as any
    const { account } = await takeTry(c, input?.email)
    const { user, session } = await auth.join(input)
    await remember(c, session, account)
    return c.json({ data: user }, 201)
  })
  route("POST", "/api/auth/login", "open", async (c) => {
    const { email, password } = ((await bodyOf(c)) ?? {}) as { email?: unknown; password?: unknown }
    const { key, account } = await takeTry(c, email)
    if (typeof email !== "string" || typeof password !== "string")
      throw new ApiError("invalid", 'Send an "email" and a "password"')
    const result = await auth.login(email, password)
    if (!result) throw new ApiError("unauthorized", "The email or the password is wrong")
    await limiter.clear(key)
    await remember(c, result.session, account)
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
    if (change?.password !== undefined) await take(c, `password ${id}`, TRIES_PER_EMAIL)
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
