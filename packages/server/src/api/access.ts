import { isIPv6 } from "node:net"
import { isStorableText } from "@powcket/schema/validate"
import type { Context, Hono, MiddlewareHandler } from "hono"
import { getCookie } from "hono/cookie"
import type { Auth } from "../auth/auth.ts"
import type { Actor } from "../content/actors.ts"
import { can, type Access, type Permission } from "../auth/permissions.ts"
import { ApiError } from "../errors.ts"

export const SESSION_COOKIE = "powcket_session"

export type Env = {
  /** Set on every route that needs a permission. */
  Variables: { access: Access }
  /** Filled in by the Node server, and missing when a request is passed straight to the app. */
  Bindings: { incoming?: { socket?: { remoteAddress?: string } } }
}
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
/** Adds a route together with what it needs, so that none can be added without deciding that. */
export type AddRoute = (
  method: Method,
  path: string,
  needs: Permission | "open",
  handler: (c: Context<Env>) => Response | Promise<Response>,
) => void

export function routesOf(app: Hono<Env>, auth: Auth): AddRoute {
  return (method, path, needs, handler) => {
    if (needs === "open") return void app.on(method, path, handler)
    app.on(method, path, async (c) => {
      c.set("access", await identify(c, auth))
      requirePermission(c, needs)
      return handler(c)
    })
  }
}

/** Finds out who makes a request. Throws if that isn't clear, without saying whether the address exists. */
export async function identify(c: Context<Env>, auth: Auth): Promise<Access> {
  const access = await findAccess(c, auth)
  if (!access) throw new ApiError("unauthorized", "Log in or send a valid token")
  return access
}

/** For routes where the permission depends on the request. */
export function requirePermission(c: Context<Env>, permission: Permission): void {
  const access = c.get("access")
  if (can(access, permission)) return
  const who =
    access.kind === "user" ? `an account with the role "${access.role}"` : access.kind === "token" ? `a token with the scope "${access.scope}"` : "a preview key"
  throw new ApiError("forbidden", `This isn't possible with ${who}`)
}

/** Who makes a change. */
export function actorOf(c: Context<Env>): Actor {
  const { kind, id } = c.get("access")
  if (kind === "preview") throw new ApiError("forbidden", "This isn't possible with a preview key")
  return { kind, id }
}

async function findAccess(c: Context<Env>, auth: Auth): Promise<Access | null> {
  const header = c.req.header("authorization")
  if (header !== undefined) {
    const token = /^Bearer +(\S+)$/i.exec(header)?.[1]
    return token === undefined ? null : auth.accessForToken(token)
  }
  const session = sessionOf(c)
  const user = session === undefined ? null : await auth.userForSession(session)
  return user && { kind: "user", id: user.id, role: user.role }
}

/** The session in the cookie. An Authorization header always decides, so the cookie doesn't count next to one. */
export function sessionOf(c: Context<Env>): string | undefined {
  return c.req.header("authorization") === undefined ? getCookie(c, SESSION_COOKIE) : undefined
}

/** Stops other websites from changing something, or logging in, through a visitor's browser. */
export function checkOrigin(publicUrl: string | undefined): MiddlewareHandler<Env> {
  return async (c, next) => {
    const isRead = c.req.method === "GET" || c.req.method === "HEAD"
    if (!isRead && c.req.header("authorization") === undefined) {
      const origin = c.req.header("origin")
      const isOwn = origin === undefined ? getCookie(c, SESSION_COOKIE) === undefined : isOwnOrigin(origin, c, publicUrl)
      if (!isOwn) throw new ApiError("forbidden", "This request came from another website, or has no Origin header with the address of this server")
    }
    await next()
  }
}

function isOwnOrigin(origin: string, c: Context<Env>, publicUrl: string | undefined): boolean {
  if (!URL.canParse(origin)) return false
  if (publicUrl !== undefined) return new URL(origin).origin === new URL(publicUrl).origin
  return new URL(origin).host === new URL(c.req.url).host
}

/** Where a request comes from, to limit how often someone can try. */
export function visitorOf(c: Context<Env>, trustProxy: boolean): string {
  const connection = c.env?.incoming?.socket?.remoteAddress ?? "unknown"
  // A proxy adds the visitor's address at the end. Everything before it may be made up.
  const forwarded = trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined
  return networkOf(forwarded || connection)
}

/** An IPv4 address, or the first half of an IPv6 address, because one visitor can have all the others in it. */
function networkOf(address: string): string {
  const bare = address
    .replace(/^\[(.*)\](:\d+)?$/, "$1")
    .replace(/^::ffff:(?=\d+\.)/i, "")
    .replace(/^(\d+(\.\d+){3}):\d+$/, "$1")
  if (!isIPv6(bare)) return bare
  const [start = "", end] = bare.toLowerCase().split("::")
  const groups = start === "" ? [] : start.split(":")
  const rest = end ? end.split(":") : []
  const all = end === undefined ? groups : [...groups, ...Array(8 - groups.length - rest.length).fill("0"), ...rest]
  return all.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(":")
}

/** The id in an address. Text that can't be stored can't be an id either. */
export function idOf(c: Context<Env>, what: string): string {
  const id = c.req.param("id")
  if (!isStorableText(id)) throw new ApiError("not_found", `There is no ${what} with this id`)
  return id
}

export const bodyOf = async (c: Context<Env>): Promise<unknown> => parseJson(await c.req.text())

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new ApiError("bad_query", "The request doesn't contain valid JSON")
  }
}
