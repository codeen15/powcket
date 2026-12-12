export type Issue = { path: string; message: string }

/** An error answer from the server. Network failures keep the error `fetch` throws. */
export class PowcketError extends Error {
  readonly status: number
  /** Such as "invalid", "conflict" or "not_found", or "bad_response" if the answer wasn't from powcket. */
  readonly code: string
  /** What is wrong, field by field. */
  readonly issues: Issue[]

  constructor(status: number, code: string, message: string, issues: Issue[] = []) {
    super(message)
    this.name = "PowcketError"
    this.status = status
    this.code = code
    this.issues = issues
  }
}
