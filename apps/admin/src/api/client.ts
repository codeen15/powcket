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

export type Method = "GET" | "POST" | "PATCH" | "DELETE"

let unauthorized: (() => void) | null = null

/** Sets what happens when the server says the session is gone. Pass null to remove it. */
export function onUnauthorized(handler: (() => void) | null): void {
  unauthorized = handler
}

/** Sends a request to the server this page came from, and returns the `data` of the answer. */
export async function api<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: { accept: "application/json" } }
  if (method !== "GET") {
    // The server refuses a write that is not JSON, so even a write without values sends an empty object.
    init.headers = { ...init.headers, "content-type": "application/json" }
    init.body = JSON.stringify(body ?? {})
  }

  let response: Response
  try {
    response = await fetch(path, init)
  } catch {
    throw new ApiFailure("network", 0, "Could not reach the server. Check the connection, then try again.")
  }

  type Answer = { data?: T; error?: Record<string, unknown> } | null
  const answer: Answer = await (response.json() as Promise<Answer>).catch(() => null) // Handled below, with the status

  if (response.ok && answer && typeof answer === "object" && "data" in answer) return answer.data as T

  const error = answer?.error
  if (error && typeof error === "object") {
    const { code, message, issues, ...extra } = error
    const failure = new ApiFailure(
      typeof code === "string" ? code : "unexpected",
      response.status,
      typeof message === "string" ? message : "The server sent an error without a message",
      Array.isArray(issues) ? (issues as Issue[]) : [],
      extra,
    )
    if (response.status === 401) unauthorized?.()
    throw failure
  }
  throw new ApiFailure("unexpected", response.status, `The server sent an answer the admin does not understand (${response.status})`)
}
