import { ApiError } from "../src/errors.ts"

/** The code and issue paths of an expected ApiError. Any other outcome fails the test. */
export async function failure(promise: Promise<unknown>): Promise<{ code: string; paths: string[] }> {
  const error = await promise.then(
    () => new Error("expected a failure"),
    (reason: unknown) => reason,
  )
  if (!(error instanceof ApiError)) throw error
  return { code: error.code, paths: error.issues.map((issue) => issue.path) }
}
