import type { Issue } from "@powcket/schema/validate"

const STATUS = {
  bad_query: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  stale: 409,
  locked: 409,
  file_changed: 409,
  losses_changed: 409,
  destructive: 409,
  blocked: 409,
  unpulled: 409,
  in_use: 409,
  unreachable_domain: 409,
  length_required: 411,
  too_large: 413,
  unsupported_media: 415,
  invalid: 422,
  rate_limited: 429,
  storage_failed: 503,
} as const

export type ErrorCode = keyof typeof STATUS

/** A problem the caller can fix. Anything else that is thrown becomes a plain 500. */
export class ApiError extends Error {
  readonly code: ErrorCode
  readonly status: (typeof STATUS)[ErrorCode]
  readonly issues: Issue[]
  /** More to say in the answer, next to the code and the message. */
  readonly extra: Record<string, unknown>

  constructor(code: ErrorCode, message: string, issues: Issue[] = [], extra: Record<string, unknown> = {}) {
    super(message)
    this.name = "ApiError"
    this.code = code
    this.status = STATUS[code]
    this.issues = issues
    this.extra = extra
  }
}
