import { readFileSync } from "node:fs"
import { parseArgs, type ParseArgsOptionsConfig } from "node:util"
import { apply } from "./cli/apply.ts"
import { check } from "./cli/check.ts"
import { dev } from "./cli/dev.ts"
import { describeError } from "./cli/output.ts"
import { pull } from "./cli/pull.ts"
import { start } from "./cli/start.ts"
import { defaultDatabaseUrl } from "./db/open.ts"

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
  port: number | undefined
  prefer: "live" | "local" | undefined
  allowDestructive: boolean
}
type Command = { run(settings: Settings, io: Io): Promise<number>; options?: ParseArgsOptionsConfig }

const COMMANDS: Record<string, Command> = {
  dev: { run: dev, options: { port: { type: "string" } } },
  start: { run: start, options: { port: { type: "string" } } },
  check: { run: check },
  apply: { run: apply, options: { "allow-destructive": { type: "boolean" } } },
  pull: { run: pull, options: { prefer: { type: "string" } } },
}

const USAGE = `Usage: powcket <command> [options]

Commands
  powcket dev     Run the server and apply the schema file whenever you save it
  powcket start   Apply the schema file to the database, then run the server
  powcket check   Show what applying the schema file would do, without changing anything
  powcket apply   Apply the schema file to the database
  powcket pull    Add schema edits made in production to the schema file

Options
  --schema <path>           The schema file (default: ./powcket.schema.ts)
  --database <address>      A postgres:// address or a SQLite file
                            (default: DATABASE_URL, then ./powcket-data/data.db)
  --port <number>           dev, start: the port to listen on (default: 4400)
  --allow-destructive       apply: delete content the schema has no place for
  --prefer <live|local>     pull: which side wins where both changed the same thing
  --help, --version`

class UsageError extends Error {}

/** Runs one command and returns its exit code: 0 for success, 1 if it failed, 2 if it was called wrongly. */
export async function runCli(args: string[], io: Io): Promise<number> {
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
    const settings = readSettings(rest, command.options)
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

function readSettings(args: string[], options: ParseArgsOptionsConfig = {}): Settings {
  let values: Record<string, unknown>
  try {
    const shared = { schema: { type: "string" }, database: { type: "string" } } as const
    values = parseArgs({ args, options: { ...shared, ...options } }).values
  } catch (error) {
    throw new UsageError((error as Error).message)
  }
  const { schema, database, port, prefer, "allow-destructive": allowDestructive } = values
  if (port !== undefined && !(/^\d{1,5}$/.test(port as string) && Number(port) <= 65535))
    throw new UsageError("--port must be a number from 0 to 65535.")
  if (prefer !== undefined && prefer !== "live" && prefer !== "local")
    throw new UsageError('--prefer must be "live" or "local".')
  return {
    schemaPath: (schema as string | undefined) || "powcket.schema.ts",
    databaseUrl: (database as string | undefined) || defaultDatabaseUrl(),
    port: port === undefined ? undefined : Number(port),
    prefer,
    allowDestructive: allowDestructive === true,
  }
}
