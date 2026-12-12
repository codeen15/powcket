import type { Issue } from "@powcket/schema/validate"

const STATUS = {
  bad_query: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_large: 413,
  unsupported_media: 415,
  invalid: 422,
  rate_limited: 429,
} as const

export type ErrorCode = keyof typeof STATUS

/** A problem the caller can fix. Anything else that is thrown becomes a plain 500. */
export class ApiError extends Error {
  readonly code: ErrorCode
  readonly status: (typeof STATUS)[ErrorCode]
  readonly issues: Issue[]

  constructor(code: ErrorCode, message: string, issues: Issue[] = []) {
    super(message)
    this.name = "ApiError"
    this.code = code
    this.status = STATUS[code]
    this.issues = issues
  }
}
