// Installs the packed packages in an empty folder, as a user would, and checks that they work and stay small.
//
//   node scripts/smoke.ts [--budgets scripts/budgets.json] [--record <file>]
//
// Packs the three packages and installs the tarballs with npm in a new project. Both folders have a space in their
// names, as Windows user folders often do. Then it checks that nothing installed runs an install script or builds
// native code, that `npx powcket` starts and serves the admin, and that a website using the packages type-checks.
// Prints one JSON line, `{ os, installBytes, readyMs, idleRssBytes }`, and with --budgets fails when a number is over
// this operating system's budget. Progress goes to stderr.
import { exec, execFile, spawn, type ChildProcess } from "node:child_process"
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs, promisify } from "node:util"
import { packAll } from "./pack.ts"

type Numbers = { installBytes: number; readyMs: number; idleRssBytes: number }

const ROOT = new URL("../", import.meta.url)
const PORT = 4480
const SERVER = `http://127.0.0.1:${PORT}`
const isWindows = process.platform === "win32"

// The names `powcket` and `@powcket/*` must never come from the registry, where they may belong to someone else: a
// scope lookup goes to an address where nothing listens, so it fails instead. Audit would send the names too.
const NPMRC = "@powcket:registry=http://127.0.0.1:9/\naudit=false\nfund=false\nupdate-notifier=false\n"

const SCHEMA = `import { defineSchema } from "@powcket/schema"

export const schema = defineSchema({
  collections: {
    pages: {
      id: "c_pages",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        slug: { id: "f_slug", type: "slug", from: "title" },
        body: { id: "f_body", type: "blocks", allow: ["hero"] },
      },
    },
  },
  blocks: {
    hero: {
      id: "b_hero",
      fields: {
        heading: { id: "f_heading", type: "text", required: true },
      },
    },
  },
})

export type Schema = typeof schema
`

const SITE = `import { createClient } from "@powcket/sdk"
import { Blocks } from "@powcket/sdk/react"
import type { Schema } from "./powcket.schema.ts"

const cms = createClient<Schema>({ url: "${SERVER}" })

export default async function Home() {
  const page = await cms.pages.findOne({ where: { slug: "home" } })
  if (!page) return <p>Nothing here yet.</p>
  return <Blocks value={page.body} components={{ hero: ({ heading }) => <h1>{heading}</h1> }} />
}

// These only compile because they are errors, so the schema's types reach the website.
export async function Wrong() {
  // @ts-expect-error there is no collection called posts
  await cms.posts.findMany()
  const page = await cms.pages.findOne()
  // @ts-expect-error every block type the field allows needs a component
  return <Blocks value={page?.body} components={{}} />
}
`

const TSCONFIG = {
  compilerOptions: {
    target: "ES2024",
    lib: ["ES2024", "DOM"],
    module: "NodeNext",
    moduleResolution: "NodeNext",
    jsx: "react-jsx",
    strict: true,
    // Checks the packages' own .d.ts files too, which import each other with .ts extensions.
    skipLibCheck: false,
    noEmit: true,
    allowImportingTsExtensions: true,
    types: [],
  },
  include: ["site.tsx", "powcket.schema.ts"],
}

const log = (text: string) => console.error(`smoke: ${text}`)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Runs a program to the end. On Windows npm and npx are `.cmd` files, which only start through a shell. */
async function run(command: string, args: string[], cwd: string): Promise<string> {
  const options = { cwd, maxBuffer: 64 * 1024 * 1024 }
  try {
    const { stdout } = isWindows && (command === "npm" || command === "npx")
      ? await promisify(exec)(`${command} ${args.map((arg) => `"${arg}"`).join(" ")}`, options)
      : await promisify(execFile)(command, args, options)
    return stdout
  } catch (error) {
    const { stdout = "", stderr = "" } = error as { stdout?: string; stderr?: string }
    throw new Error(`${command} ${args.join(" ")} failed in ${cwd}\n${stdout}${stderr}`, { cause: error })
  }
}

/** Every file under `dir`, without following links. */
function* files(dir: string): Generator<{ path: string; size: number }> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* files(path)
    else yield { path, size: lstatSync(path).size }
  }
}

/** The installed packages, as `node_modules/...` paths, from npm's lockfile. */
function installed(project: string): Record<string, { resolved?: string }> {
  const lock = JSON.parse(readFileSync(join(project, "package-lock.json"), "utf8")) as {
    packages: Record<string, { resolved?: string }>
  }
  return Object.fromEntries(Object.entries(lock.packages).filter(([path]) => path !== ""))
}

/** Every copy of powcket's packages must be one of the tarballs, never something from the registry. */
function checkLocal(project: string): void {
  const isOurs = (path: string) => /(^|\/)node_modules\/(powcket|@powcket\/[^/]+)$/.test(path)
  const ours = Object.entries(installed(project)).filter(([path]) => isOurs(path))
  const names = ours.map(([path]) => path).sort()
  const expected = ["node_modules/@powcket/schema", "node_modules/@powcket/sdk", "node_modules/powcket"]
  if (names.join() !== expected.join()) throw new Error(`Expected one copy of each package, found ${names.join(", ")}`)
  for (const [path, { resolved }] of ours)
    if (!resolved?.startsWith("file:")) throw new Error(`${path} came from ${resolved}, not from a tarball`)
}

/** Fails if anything installed runs code at install time or contains native code. */
function checkNoInstallCode(project: string): void {
  const problems: string[] = []
  for (const path of Object.keys(installed(project))) {
    const manifest = join(project, path, "package.json")
    if (!existsSync(manifest)) continue // an optional dependency for another operating system
    const { scripts = {} } = JSON.parse(readFileSync(manifest, "utf8"))
    for (const name of ["preinstall", "install", "postinstall"])
      if (scripts[name]) problems.push(`${path} has a ${name} script: ${scripts[name]}`)
  }
  for (const { path } of files(join(project, "node_modules")))
    if (/(^|[\\/])binding\.gyp$|\.node$/.test(path)) problems.push(`${path} is native code`)
  if (problems.length > 0) throw new Error(`Installing runs or builds code:\n${problems.join("\n")}`)
}

/** Whether the server answers its health check. */
async function healthy(): Promise<boolean> {
  try {
    const response = await fetch(`${SERVER}/api/health`)
    await response.body?.cancel()
    return response.status === 200
  } catch {
    return false
  }
}

type Process = { pid: number; parent: number; name: string; rssBytes: number }

/** The running processes, with memory as `process.memoryUsage().rss` reports it: RSS, or the working set on Windows. */
async function processes(cwd: string): Promise<Process[]> {
  if (isWindows) {
    const command =
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize | ConvertTo-Json"
    const list = JSON.parse(await run("powershell", ["-NoProfile", "-Command", command], cwd))
    return list.map((item: Record<string, any>) => ({
      pid: item.ProcessId,
      parent: item.ParentProcessId,
      name: item.Name,
      rssBytes: Number(item.WorkingSetSize),
    }))
  }
  const found: Process[] = []
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
      const status = readFileSync(`/proc/${pid}/status`, "utf8")
      // The program, not the process name: npm renames its process "npm exec".
      const name = basename(readlinkSync(`/proc/${pid}/exe`))
      const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1])
      const rssKb = Number(/^VmRSS:\s+(\d+) kB/m.exec(status)?.[1] ?? 0)
      found.push({ pid: Number(pid), parent, name, rssBytes: rssKb * 1024 })
    } catch {
      // It ended while the list was read.
    }
  }
  return found
}

/** The powcket server: the deepest Node process under `npx`, which runs npm, a shell and then the server. */
async function serverProcess(root: number, cwd: string): Promise<Process> {
  const all = await processes(cwd)
  let deepest: { process: Process; depth: number } | undefined
  const visit = (pid: number, depth: number) => {
    for (const child of all.filter((item) => item.parent === pid)) {
      const isNode = /^node(\.exe)?$/i.test(child.name)
      if (isNode && depth > (deepest?.depth ?? -1)) deepest = { process: child, depth }
      visit(child.pid, depth + 1)
    }
  }
  visit(root, 0)
  if (!deepest) throw new Error("Couldn't find the server's process")
  return deepest.process
}

function stop(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()))
  if (isWindows) execFile("taskkill", ["/pid", String(child.pid), "/t", "/f"])
  else process.kill(-child.pid!, "SIGTERM") // the whole group: npx, the shell and the server
  return exited
}

/** Starts the server, times it from process start to ready, reads its idle memory and checks the admin. */
async function checkServer(project: string): Promise<Pick<Numbers, "readyMs" | "idleRssBytes">> {
  if (await healthy()) throw new Error(`Something is already listening on port ${PORT}`)
  const args = ["--no-install", "powcket", "start", "--port", String(PORT), "--database", "data.db"]
  const started = performance.now()
  const child = isWindows
    ? spawn(`npx ${args.join(" ")}`, { cwd: project, shell: true, stdio: ["ignore", "pipe", "pipe"] })
    : spawn("npx", args, { cwd: project, detached: true, stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  child.stdout!.on("data", (data) => (output += data))
  child.stderr!.on("data", (data) => (output += data))
  let failed: Error | undefined
  child.once("error", (error) => (failed = error))
  try {
    while (!(await healthy())) {
      if (failed) throw new Error(`Couldn't run npx: ${failed.message}`)
      if (child.exitCode !== null) throw new Error(`powcket start stopped with code ${child.exitCode}:\n${output}`)
      if (performance.now() - started > 60_000) throw new Error(`powcket start wasn't ready after 60 seconds:\n${output}`)
      await sleep(10)
    }
    const readyMs = Math.round(performance.now() - started)
    log(`ready in ${readyMs} ms`)

    await sleep(3000)
    const { rssBytes: idleRssBytes } = await serverProcess(child.pid!, project)

    // Read after measuring, so the admin's files don't count towards idle memory.
    const admin = await fetch(`${SERVER}/admin/`)
    const html = await admin.text()
    if (admin.status !== 200 || !admin.headers.get("content-type")?.startsWith("text/html"))
      throw new Error(`/admin/ answered ${admin.status} ${admin.headers.get("content-type")}`)
    const script = /<script type="module"[^>]* src="(\/admin\/assets\/[^"]+\.js)"/.exec(html)?.[1]
    if (!script) throw new Error(`/admin/ isn't the admin:\n${html}`)
    const asset = await fetch(new URL(script, SERVER))
    await asset.body?.cancel()
    if (asset.status !== 200) throw new Error(`${script} answered ${asset.status}`)
    return { readyMs, idleRssBytes }
  } finally {
    await stop(child)
  }
}

function overBudget(numbers: Numbers, budgetsPath: string): string[] {
  const budgets = JSON.parse(readFileSync(budgetsPath, "utf8"))[process.platform] as Numbers | undefined
  if (!budgets) return [`${budgetsPath} has no budgets for ${process.platform}`]
  return (Object.keys(budgets) as (keyof Numbers)[])
    .filter((name) => numbers[name] > budgets[name])
    .map((name) => `${name} is ${numbers[name]}, over the budget of ${budgets[name]}`)
}

async function smoke(budgetsPath: string | undefined, recordPath: string | undefined): Promise<number> {
  const packs = mkdtempSync(join(tmpdir(), "powcket packs "))
  const project = mkdtempSync(join(tmpdir(), "powcket site "))
  try {
    log(`packing into ${packs}`)
    const tarballs = await packAll(packs)

    log(`installing into ${project}`)
    const manifest = { name: "site", private: true, type: "module" }
    writeFileSync(join(project, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`)
    writeFileSync(join(project, ".npmrc"), NPMRC)
    // One install, so powcket's dependency on @powcket/schema is the schema tarball.
    await run("npm", ["install", tarballs.schema, tarballs.sdk, tarballs.server], project)
    checkLocal(project)
    checkNoInstallCode(project)
    let installBytes = 0
    for (const { size } of files(join(project, "node_modules"))) installBytes += size

    const version = (await run("npx", ["--no-install", "powcket", "--version"], project)).trim()
    if (version !== "0.1.0") throw new Error(`npx powcket --version printed "${version}", not 0.1.0`)

    writeFileSync(join(project, "powcket.schema.ts"), SCHEMA)
    const { readyMs, idleRssBytes } = await checkServer(project)

    log("type-checking a website")
    // Only for the type-check, after measuring the install: React is an optional peer dependency of @powcket/sdk.
    await run("npm", ["install", "--save-dev", "react@19", "@types/react@19"], project)
    checkLocal(project)
    writeFileSync(join(project, "site.tsx"), SITE)
    writeFileSync(join(project, "tsconfig.json"), JSON.stringify(TSCONFIG, null, 2))
    const tsc = fileURLToPath(new URL("node_modules/typescript/bin/tsc", ROOT))
    await run(process.execPath, [tsc, "-p", project], project)

    const numbers: Numbers = { installBytes, readyMs, idleRssBytes }
    const line = JSON.stringify({ os: process.platform, ...numbers })
    console.log(line)
    if (recordPath) writeFileSync(recordPath, `${line}\n`)
    const problems = budgetsPath ? overBudget(numbers, budgetsPath) : []
    for (const problem of problems) console.error(`smoke: ${problem}`)
    return problems.length > 0 ? 1 : 0
  } finally {
    for (const dir of [project, packs]) rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { budgets: { type: "string" }, record: { type: "string" } } })
  process.exitCode = await smoke(values.budgets, values.record)
}
