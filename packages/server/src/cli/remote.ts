import type { SchemaDef } from "@powcket/schema"
import { parseSchema, SchemaError } from "@powcket/schema/validate"
import type { Scope } from "../auth/permissions.ts"
import type { Revision } from "../migrate/revisions.ts"
import { ApiError } from "../errors.ts"
import { CliError } from "./output.ts"

const TIMEOUT_MS = 30_000

/** The token for another server. It isn't an option, because those end up in the shell's history. */
export function tokenFromEnv(scope: Scope): string {
  const token = process.env.POWCKET_TOKEN?.trim()
  if (!token)
    throw new CliError(
      `Set POWCKET_TOKEN to a token with the scope "${scope}". \`powcket token create\` makes one on the server.`,
    )
  // Checked here, because the error from `fetch` would show the token.
  if (!/^[\x21-\x7e]+$/.test(token)) throw new CliError("POWCKET_TOKEN doesn't contain a token.")
  return token
}

/** The schema a server uses now. */
export async function fetchSchema(url: string, token: string): Promise<SchemaDef> {
  return checkedSchema(url, await ask(url, "schema", token, "read"))
}

/** Every schema a server has used, oldest first. */
export async function fetchRevisions(url: string, token: string): Promise<Revision[]> {
  const revisions = await ask(url, "schema/revisions", token, "drafts")
  if (!Array.isArray(revisions) || !revisions.every(isRevision)) throw notPowcket(url)
  for (const { schema } of revisions) checkedSchema(url, schema)
  return revisions
}

/** Asks another server's API: a GET, or a POST with JSON when there is a body. Returns the answer's data. */
export async function ask(url: string, path: string, token: string, scope: Scope, body?: unknown): Promise<unknown> {
  let response: Response
  let answer: any
  try {
    const headers: Record<string, string> = { accept: "application/json", authorization: `Bearer ${token}` }
    if (body !== undefined) headers["content-type"] = "application/json"
    // Following a redirect could send the token to someone else.
    response = await fetch(`${url}/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    answer = parse(await response.text())
  } catch (error) {
    const { cause, message } = error as Error & { cause?: { code?: string; message?: string } }
    throw new CliError(`Can't reach ${url}: ${cause?.code ?? cause?.message ?? message}`)
  }
  const location = response.headers.get("location")
  if (response.status >= 300 && response.status < 400 && location !== null && URL.canParse(location, url))
    throw new CliError(`${url} redirects to ${new URL(location, url).origin}. If you trust that address, use it instead.`)

  const code = answer?.error?.code
  if (code === "unauthorized") throw new CliError(`${url} didn't accept the token in POWCKET_TOKEN.`)
  if (code === "forbidden") throw new CliError(`The token in POWCKET_TOKEN needs the scope "${scope}" for this.`)
  if (code === "internal") throw new CliError(`Something went wrong on ${url}. Its log says what.`)
  // A question it understood and refused, such as a query that is too large, is kept as the API's error.
  if (code === "bad_query" || code === "invalid" || code === "not_found")
    throw new ApiError(code, `${url} refused this: ${answer.error.message}`, Array.isArray(answer.error.issues) ? answer.error.issues : [])
  if (!response.ok || answer?.data === undefined) throw notPowcket(url)
  return answer.data
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The result ends up in a code file, so nothing but a complete schema may pass. */
function checkedSchema(url: string, schema: unknown): SchemaDef {
  try {
    parseSchema(schema)
    return schema as SchemaDef
  } catch (error) {
    if (!(error instanceof SchemaError)) throw error
    throw new CliError(
      `The schema from ${url} isn't valid, so nothing was changed. It may run another version of powcket.\n${error.message}`,
    )
  }
}

function isRevision(value: any): value is Revision {
  return /^r_[a-z0-9]{4,32}$/.test(value?.id) && (value.source === "file" || value.source === "live")
}

const notPowcket = (url: string) => new CliError(`The answer from ${url} wasn't from powcket. Check the address.`)
