import { readFileSync } from "node:fs"
import { parseArgs, type ParseArgsOptionsConfig } from "node:util"
import type { Role, Scope } from "./auth/permissions.ts"
import { apply } from "./cli/apply.ts"
import { build } from "./cli/build.ts"
import { check } from "./cli/check.ts"
import { dev } from "./cli/dev.ts"
import { invite } from "./cli/invite.ts"
import { describeError, UsageError } from "./cli/output.ts"
import { pull } from "./cli/pull.ts"
import { site } from "./cli/site.ts"
import { start } from "./cli/start.ts"
import { token } from "./cli/token.ts"
import { types } from "./cli/types.ts"
import { defaultDatabaseUrl } from "./db/open.ts"
import { parsePublicUrl } from "./server.ts"

/** How a command talks to the terminal. */
export type Io = {
  out(text: string): void
  error(text: string): void
  /** Asks a yes or no question. Missing when there is no one to answer it. */
  confirm?(question: string, signal: AbortSignal): Promise<boolean>
  /** Aborted when the command should stop. */
  signal: AbortSignal
}
export type Settings = {
  schemaPath: string
  databaseUrl: string
  /** Another powcket server to use instead of a database. */
  url: string | undefined
  port: number | undefined
  host: string | undefined
  publicUrl: string | undefined
  trustProxy: boolean
  /** Where files are kept: a folder or s3://bucket. */
  files: string | undefined
  /** In MB. */
  maxUpload: number | undefined
  prefer: "live" | "local" | undefined
  allowDestructive: boolean
  scope: Scope | undefined
  role: Role | undefined
  /** build: where the website goes, and whether warnings fail it. */
  out: string
  strict: boolean
  /** What was given besides options. */
  words: string[]
}
type Command = {
  run(settings: Settings, io: Io): Promise<number>
  options?: ParseArgsOptionsConfig
  /** How many words it takes besides options. None unless it says so. */
  positionals?: number
  /** Whether `--url` and POWCKET_PUBLIC_URL are the address to link to, next to a database. Otherwise `--url` replaces the database. */
  urlIsLink?: boolean
  /** Whether it reads files and links to them, so POWCKET_FILES and POWCKET_PUBLIC_URL count for it. */
  readsFiles?: boolean
}

const SERVER_OPTIONS = {
  port: { type: "string" },
  host: { type: "string" },
  "public-url": { type: "string" },
  "trust-proxy": { type: "boolean" },
  files: { type: "string" },
  "max-upload": { type: "string" },
} as const

const COMMANDS: Record<string, Command> = {
  dev: { run: dev, options: SERVER_OPTIONS },
  start: { run: start, options: SERVER_OPTIONS },
  check: { run: check },
  apply: { run: apply, options: { "allow-destructive": { type: "boolean" } } },
  pull: { run: pull, options: { prefer: { type: "string" }, url: { type: "string" } } },
  types: { run: types, options: { url: { type: "string" } } },
  token: { run: token, options: { scope: { type: "string" } }, positionals: 2 },
  invite: { run: invite, options: { role: { type: "string" }, url: { type: "string" } }, urlIsLink: true },
  build: {
    run: build,
    options: { out: { type: "string" }, strict: { type: "boolean" }, url: { type: "string" }, files: { type: "string" }, "public-url": { type: "string" } },
    readsFiles: true,
  },
  site: { run: site, positionals: 1 },
}

const USAGE = `Usage: powcket <command> [options]

Commands
  powcket dev     Run the server and apply the schema file whenever you save it
  powcket start   Apply the schema file to the database, then run the server
  powcket check   Show what applying the schema file would do, without changing anything
  powcket apply   Apply the schema file to the database
  powcket pull    Add schema edits made in production to the schema file
  powcket types   Write the schema of a running server to a file, for a website in another repo
  powcket token   Manage API tokens: create <name>, list, or remove <id>
  powcket invite  Make a code and a link that create an account
  powcket build   Write the website in site/ with published content, for any static host
  powcket site    init: make a website in site/, next to the schema file, to start from

Options
  --schema <path>           The schema file (default: ./powcket.schema.ts)
  --database <address>      A postgres:// address or a SQLite file
                            (default: DATABASE_URL, then ./powcket-data/data.db)
  --port <number>           dev, start: the port to listen on (default: 4400)
  --host <address>          dev, start: the address to listen on, such as 0.0.0.0 for
                            every network (default: POWCKET_HOST, then 127.0.0.1)
  --public-url <address>    dev, start, build: the address people use, such as
                            https://cms.example.com (default: POWCKET_PUBLIC_URL)
  --trust-proxy             dev, start: tell visitors apart by X-Forwarded-For. Only use it
                            behind a proxy that sets it (or POWCKET_TRUST_PROXY=1)
  --files <place>           dev, start, build: a folder, or s3://bucket/folder with its keys in AWS_*
                            variables (default: POWCKET_FILES, then next to the database)
  --max-upload <MB>         dev, start: the largest file people can upload
                            (default: POWCKET_MAX_UPLOAD, then 50)
  --allow-destructive       apply: delete content the schema has no place for
  --prefer <live|local>     pull: which side wins where both changed the same thing
  --url <address>           pull, types, build: a running server to use instead of a database. Needs a
                            token in POWCKET_TOKEN, with the scope drafts (pull) or read (types, build)
                            invite: the address people use, to print a link to join (default:
                            POWCKET_PUBLIC_URL, otherwise only the code is printed)
  --scope <name>            token create: read for published content, drafts to include
                            drafts, or write to change content (default: read)
  --role <owner|editor>     invite: what the account can do (default: editor)
  --out <folder>            build: where the website goes (default: dist). Only a folder that is
                            empty or that build made is replaced
  --strict                  build: fail when there are warnings, such as for CI
  --help, --version`

/** Runs one command and returns its exit code: 0 for success, 1 if it failed, 2 if it was called wrongly. */
export async function runCli(args: string[], terminal: Io): Promise<number> {
  const io = withoutControls(terminal)
  const [name = "--help", ...rest] = args
  if (name === "help" || name === "--help" || name === "-h" || rest.includes("--help")) {
    io.out(USAGE)
    return 0
  }
  if (name === "--version") {
    const file = readFileSync(new URL("../package.json", import.meta.url), "utf8")
    io.out(JSON.parse(file).version)
    return 0
  }
  try {
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined
    if (!command) throw new UsageError(`There is no command "${name}".`)
    const settings = readSettings(rest, command)
    return await command.run(settings, io)
  } catch (error) {
    if (error instanceof UsageError) {
      io.error(`${error.message}\nRun \`powcket --help\` to see what's possible.`)
      return 2
    }
    io.error(describeError(error))
    return 1
  }
}

/**
 * What a command prints can hold text from elsewhere, such as another server's answer or a schema's labels, and a
 * terminal runs what a control character starts. powcket prints none of its own, so all but new lines and tabs go.
 */
function withoutControls(io: Io): Io {
  const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
  const { confirm } = io
  return {
    ...io,
    out: (text) => io.out(clean(text)),
    error: (text) => io.error(clean(text)),
    ...(confirm && { confirm: (question: string, signal: AbortSignal) => confirm(clean(question), signal) }),
  }
}

function readSettings(args: string[], { options = {}, positionals = 0, urlIsLink = false, readsFiles = false }: Command): Settings {
  let values: Record<string, unknown>
  let words: string[]
  try {
    const shared = { schema: { type: "string" }, database: { type: "string" } } as const
    const parsed = parseArgs({ args, options: { ...shared, ...options }, allowPositionals: positionals > 0 })
    values = parsed.values
    words = parsed.positionals
  } catch (error) {
    throw new UsageError((error as Error).message)
  }
  if (words.length > positionals) throw new UsageError(`"${words[positionals]}" is one word too many. Use quotes around a name with spaces.`)
  const { schema, database, port, prefer, scope, role, "allow-destructive": allowDestructive } = values
  if (port !== undefined && !(/^\d{1,5}$/.test(port as string) && Number(port) <= 65535))
    throw new UsageError("--port must be a number from 0 to 65535.")
  if (prefer !== undefined && prefer !== "live" && prefer !== "local")
    throw new UsageError('--prefer must be "live" or "local".')
  if (scope !== undefined && scope !== "read" && scope !== "drafts" && scope !== "write")
    throw new UsageError('--scope must be "read", "drafts" or "write".')
  if (role !== undefined && role !== "owner" && role !== "editor")
    throw new UsageError('--role must be "owner" or "editor".')
  if (!urlIsLink && values.url !== undefined && database !== undefined) throw new UsageError("Use either --url or --database.")
  if (readsFiles && values.url !== undefined && (values.files !== undefined || values["public-url"] !== undefined))
    throw new UsageError("--files and --public-url only work with a database. With --url, files have the addresses that server gives them.")
  // Only commands that run a server, or read its files, look at its environment variables.
  const isServer = "host" in options
  const readsFilesHere = readsFiles && values.url === undefined
  const fromEnv = (name: string) => (isServer || (readsFilesHere && name === "POWCKET_FILES") ? process.env[name] : undefined)
  const publicUrlFromEnv = isServer || urlIsLink || readsFilesHere ? process.env.POWCKET_PUBLIC_URL : undefined
  const publicUrl = (values["public-url"] as string | undefined) || publicUrlFromEnv || undefined
  return {
    schemaPath: (schema as string | undefined) || "powcket.schema.ts",
    databaseUrl: (database as string | undefined) || defaultDatabaseUrl(),
    url: values.url === undefined ? undefined : readServerUrl(values.url as string),
    port: port === undefined ? undefined : Number(port),
    host: (values.host as string | undefined) || fromEnv("POWCKET_HOST") || undefined,
    publicUrl: publicUrl === undefined ? undefined : readPublicUrl(publicUrl),
    files: (values.files as string | undefined) || fromEnv("POWCKET_FILES") || undefined,
    maxUpload: readMaxUpload((values["max-upload"] as string | undefined) ?? (fromEnv("POWCKET_MAX_UPLOAD") || undefined)),
    trustProxy: values["trust-proxy"] === true || readSwitch("POWCKET_TRUST_PROXY", fromEnv("POWCKET_TRUST_PROXY")),
    prefer,
    allowDestructive: allowDestructive === true,
    out: (values.out as string | undefined) || "dist",
    strict: values.strict === true,
    scope,
    role,
    words,
  }
}

function readPublicUrl(text: string): string {
  try {
    return parsePublicUrl(text)
  } catch {
    throw new UsageError("--public-url must look like https://cms.example.com, without a path.")
  }
}

function readMaxUpload(text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  if (!/^\d{1,4}$/.test(text) || Number(text) < 1 || Number(text) > 5000)
    throw new UsageError("--max-upload must be a whole number of MB, from 1 to 5000.")
  return Number(text)
}

function readSwitch(name: string, value: string | undefined): boolean {
  if (value === "1" || value === "true") return true
  if (!value || value === "0" || value === "false") return false
  throw new UsageError(`${name} must be 1 or 0.`)
}

function readServerUrl(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : undefined
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new UsageError("--url must look like https://cms.example.com.")
  return url.href.replace(/\/+$/, "")
}
