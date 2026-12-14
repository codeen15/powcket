import type { SchemaDef } from "@powcket/schema"
import { PowcketError } from "./errors.ts"
import type { Client } from "./types.ts"

export type ClientOptions = {
  /** Where powcket runs, such as "http://localhost:4400". */
  url: string
  token?: string
  /**
   * The key from a preview's address (see `previewKey`). It is used instead of the token, and reads drafts unless a
   * query has a `stage`. Drafts may lack required fields, although the types say those are always there.
   */
  preview?: string | undefined
  /** Replaces the global `fetch`, for example to set caching options. */
  fetch?: typeof fetch
}

type Send = (method: string, path: string, body?: unknown) => Promise<any>
type Query = Record<string, unknown>
type Options = { version?: number }

// Servers and proxies limit the length of an address, so longer queries go in the body.
const MAX_QUERY = 2000

/** Creates a client. All names and types come from `S`, the type of your schema. */
export function createClient<S extends SchemaDef>(options: ClientOptions): Client<S> {
  const send = sender(options)
  const stage = options.preview ? "draft" : undefined
  const entities = new Map<string, object>()
  return new Proxy({} as Client<S>, {
    get(_target, name) {
      // Without this, `await cms` would treat the client as a promise that never finishes.
      if (typeof name === "symbol" || name === "then") return undefined
      if (!entities.has(name)) entities.set(name, entityMethods(send, name, stage))
      return entities.get(name)
    },
  })
}

/** The types only show the methods that fit. At runtime nothing says if a name is a collection or a singleton. */
function entityMethods(send: Send, name: string, stage: "draft" | undefined) {
  const collection = `content/${encodeURIComponent(name)}`
  const singleton = `singletons/${encodeURIComponent(name)}`

  const read = (path: string, asked: Query = {}) => {
    checkValues(asked.where, "where", false)
    const query = stage && asked.stage === undefined ? { ...asked, stage } : asked
    const text = encodeURIComponent(JSON.stringify(query))
    if (text.length > MAX_QUERY) return send("POST", path.replace(collection, `${collection}/query`), query)
    return send("GET", Object.keys(query).length > 0 ? `${path}?q=${text}` : path)
  }
  const write = (method: string, path: string, data: unknown, options?: unknown) => {
    checkValues(data, "data", true)
    return send(method, path, withVersion(data, options))
  }
  const entry = (id: unknown) => {
    if (typeof id !== "string" || id === "") throw new TypeError(`"${name}" needs the id of an entry, but got ${id}`)
    return `${collection}/${encodeURIComponent(id)}`
  }
  // Singleton options always have a `version`, which tells `update(data, options)` from `update(id, data)`.
  const isOptions = (value: unknown) => typeof value === "object" && value !== null && "version" in value
  const withVersion = (data: unknown, options: unknown) =>
    isOptions(options) && (options as Options).version !== undefined
      ? { ...(data as object), version: (options as Options).version }
      : data
  const publishing = (verb: string, args: unknown[]) => {
    const isSingleton = args.length === 0 || (args.length === 1 && isOptions(args[0]))
    const [path, options] = isSingleton ? [singleton, args[0]] : [entry(args[0]), args[1]]
    return send("POST", `${path}/${verb}`, withVersion(undefined, options))
  }

  return {
    find: async (query?: Query) => read(collection, query),
    findOne: async (query?: Query) => (await read(collection, { ...query, limit: 1 }))[0] ?? null,
    count: async (query?: Query) => read(`${collection}/count`, query),
    get: async (query?: Query) => read(singleton, query),
    create: async (data: unknown) => write("POST", collection, data),
    update: async (...args: unknown[]) => {
      const isSingleton = typeof args[0] !== "string" && (args[1] === undefined || isOptions(args[1]))
      if (isSingleton) return write("PATCH", singleton, args[0], args[1])
      return write("PATCH", entry(args[0]), args[1], args[2])
    },
    delete: async (id: unknown) => void (await send("DELETE", entry(id))),
    publish: async (...args: unknown[]) => publishing("publish", args),
    unpublish: async (...args: unknown[]) => send("POST", `${args.length === 0 ? singleton : entry(args[0])}/unpublish`),
  }
}

function sender(options: ClientOptions): Send {
  const base = options.url.replace(/\/+$/, "")
  const request = options.fetch ?? ((input, init) => fetch(input, init))
  return async (method, path, body) => {
    const headers: Record<string, string> = { accept: "application/json" }
    const token = options.preview || options.token
    if (token) headers.authorization = `Bearer ${token}`
    if (method !== "GET") headers["content-type"] = "application/json"
    const init: RequestInit = { method, headers }
    if (body !== undefined) init.body = JSON.stringify(body)
    const response = await request(`${base}/api/${path}`, init)

    const answer = await response.json().catch(() => undefined)
    if (response.ok && answer?.data !== undefined) return answer.data
    const error = answer?.error
    if (!response.ok && error?.code) throw new PowcketError(response.status, error.code, error.message, error.issues)
    const message = `The answer from ${base} (status ${response.status}) wasn't from powcket. Check the url.`
    throw new PowcketError(response.status, "bad_response", message)
  }
}

/**
 * JSON silently drops undefined and turns NaN and invalid dates into null. In a filter that would match
 * other entries than you asked for, and in data it would clear the field, so both are refused.
 */
function checkValues(value: unknown, path: string, allowUndefined: boolean): void {
  if (value instanceof Date || typeof value === "number") {
    if (!Number.isFinite(Number(value))) throw new TypeError(`"${path}" is not a usable value: ${value}`)
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined && !allowUndefined) throw new TypeError(`"${path}.${key}" is undefined`)
      checkValues(item, `${path}.${key}`, allowUndefined)
    }
  }
}
