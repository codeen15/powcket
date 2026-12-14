export type Issue = { path: string; message: string }

/** An answer that was not `{ data }`: the server refused, or could not be reached. */
export class ApiFailure extends Error {
  readonly code: string
  readonly status: number
  readonly issues: Issue[]
  /** Anything else the server sent with the error, such as `version` and `updatedBy` of a stale save. */
  readonly extra: Record<string, unknown>

  constructor(code: string, status: number, message: string, issues: Issue[] = [], extra: Record<string, unknown> = {}) {
    super(message)
    this.name = "ApiFailure"
    this.code = code
    this.status = status
    this.issues = issues
    this.extra = extra
  }
}

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

const unreachable = () => new ApiFailure("network", 0, "Could not reach the server. Check the connection, then try again.")

export type RequestOptions = {
  /** Lets the request finish after the page closes, for a save sent while the tab is closing. */
  keepalive?: boolean
}

let unauthorized: (() => void) | null = null
const claims: Array<() => boolean> = []

/** Sets what happens when the server says the session is gone. Pass null to remove it. */
export function onUnauthorized(handler: (() => void) | null): void {
  unauthorized = handler
}

/**
 * Asks `claim` first whenever the server says the session is gone. When it returns true it has dealt with it (an
 * editor with unsaved changes asks the person to log in again in place), and the handler set by `onUnauthorized`
 * is not called. Returns a function that removes the claim.
 */
export function claimUnauthorized(claim: () => boolean): () => void {
  claims.push(claim)
  return () => {
    const at = claims.indexOf(claim)
    if (at >= 0) claims.splice(at, 1)
  }
}

/** Sends a request to the server this page came from, and returns the `data` of the answer. */
export async function api<T>(method: Method, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: { accept: "application/json" } }
  if (options.keepalive) init.keepalive = true
  if (method !== "GET") {
    // The server refuses a write that is not JSON, so even a write without values sends an empty object.
    init.headers = { ...init.headers, "content-type": "application/json" }
    init.body = JSON.stringify(body ?? {})
  }

  let response: Response
  try {
    response = await fetch(path, init)
  } catch (error) {
    // The browser refuses a keepalive request at once when its body is too big: send it the usual way.
    if (!(init.keepalive && error instanceof TypeError)) throw unreachable()
    try {
      response = await fetch(path, { ...init, keepalive: false })
    } catch {
      throw unreachable()
    }
  }

  return readAnswer(response.status, await response.text().catch(() => "")) as T
}

/**
 * Returns the `data` of an answer, or throws an ApiFailure that says what is wrong. Also tells whoever listens when
 * the session is gone, so every way of sending a request should end here.
 */
export function readAnswer(status: number, text: string): unknown {
  let answer: { data?: unknown; error?: Record<string, unknown> } | null = null
  try {
    answer = JSON.parse(text)
  } catch {
    // Not an answer of powcket. Handled below, with the status.
  }

  if (status >= 200 && status < 300 && answer && typeof answer === "object" && "data" in answer) return answer.data

  const error = answer?.error
  if (error && typeof error === "object") {
    const { code, message, issues, ...extra } = error
    const failure = new ApiFailure(
      typeof code === "string" ? code : "unexpected",
      status,
      typeof message === "string" ? message : "The server sent an error without a message",
      Array.isArray(issues) ? (issues as Issue[]) : [],
      extra,
    )
    if (status === 401 && !claims.some((claim) => claim())) unauthorized?.()
    throw failure
  }
  // powcket explains its own limit, so this comes from something in front of it.
  if (status === 413) throw new ApiFailure("too_large", status, "This is larger than the server accepts. Ask whoever runs it to raise the limit of its proxy.")
  throw new ApiFailure("unexpected", status, `The server sent an answer the admin does not understand (${status})`)
}
