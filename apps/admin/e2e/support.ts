import { execFileSync, spawn } from "node:child_process"
import { copyFileSync, mkdtempSync } from "node:fs"
import { join, resolve } from "node:path"
import { crc32, deflateSync } from "node:zlib"
import { expect, type Locator, type Page } from "@playwright/test"

/** What the tests share: where the server runs, and how to reach its command line. */
export const PORT = 4455
export const BASE_URL = `http://127.0.0.1:${PORT}`
/** Where `startProduction` runs `powcket start`. */
export const PRODUCTION_PORT = 4456
export const REPO = resolve(import.meta.dirname, "../../..")
/** The committed test schema. The servers run on copies of it, so the builder tests never change it. */
export const SCHEMA = "apps/admin/e2e/powcket.schema.ts"

/** The owner made by editing.spec.ts. The other tests start logged in as them, from the saved session. */
export const OWNER = { name: "Olive Owner", email: "olive@example.com", password: "correct horse battery staple" }

/** Set by global-setup.ts. */
export function setting(name: "POWCKET_JOIN_URL" | "POWCKET_E2E_DIR" | "POWCKET_E2E_DATABASE" | "POWCKET_E2E_SCHEMA"): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set. Run the tests with \`pnpm --filter admin e2e\`.`)
  return value
}

/** The owner's saved session. */
export function ownerState(): string {
  return join(setting("POWCKET_E2E_DIR"), "owner.json")
}

/** Runs the powcket command line and returns what it printed. */
export function cli(...args: string[]): string {
  return execFileSync(process.execPath, ["packages/server/src/bin.ts", ...args], {
    cwd: REPO,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim()
}

/** Runs the powcket command line against the test database and returns what it printed. */
export function powcket(...args: string[]): string {
  return cli(...args, "--database", setting("POWCKET_E2E_DATABASE"))
}

/** A running `powcket dev` or `powcket start`. */
export type Server = {
  url: string
  /** The link that creates the owner account. Empty when the database already has an owner. */
  joinUrl: string
  /** Everything the server has printed so far, on either stream. */
  output(): string
  stop(): Promise<void>
}

/**
 * Runs `powcket <args>` and waits until it is running and, unless `hasOwner`, has printed the join link. `stop`
 * sends Ctrl+C, and kills the server if it hasn't stopped 5 seconds later.
 */
export async function serve(args: string[], { hasOwner = false } = {}): Promise<Server> {
  const server = spawn(process.execPath, ["packages/server/src/bin.ts", ...args], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] })
  const stop = async () => {
    if (server.exitCode !== null || server.signalCode !== null) return
    const exited = new Promise((resolve) => server.once("exit", resolve))
    server.kill("SIGINT")
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL")
  }

  let output = ""
  const ready = new Promise<{ url: string; joinUrl: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`powcket ${args[0]} wasn't ready in time:\n${output}`)), 30_000)
    const read = (chunk: Buffer) => {
      output += chunk.toString()
      // Both end their line, so one cut off at the end of a chunk isn't taken.
      const url = /powcket is running at (https?:\/\/\S+)\s/.exec(output)?.[1]
      const joinUrl = /(https?:\/\/\S+\/admin\/join\?code=\S+)\s/.exec(output)?.[1]
      if (url && (joinUrl || hasOwner)) {
        clearTimeout(timer)
        resolve({ url, joinUrl: joinUrl ?? "" })
      }
    }
    server.stdout.on("data", read)
    server.stderr.on("data", read)
    server.once("exit", (code) => {
      clearTimeout(timer)
      reject(new Error(`powcket ${args[0]} stopped with code ${code}:\n${output}`))
    })
  })

  try {
    return { ...(await ready), output: () => output, stop }
  } catch (error) {
    await stop()
    throw error
  }
}

/** A `powcket start` server with its own schema file and database. */
export type Production = Server & { schema: string; database: string }

/**
 * Runs `powcket start` on PRODUCTION_PORT, on a new copy of the test schema and a new database, inside the folder
 * global setup removes. Given `files`, it starts on those instead, such as to restart on a database that has an owner.
 */
export async function startProduction(files?: { schema: string; database: string }): Promise<Production> {
  let schema: string
  let database: string
  if (files) ({ schema, database } = files)
  else {
    const dir = mkdtempSync(join(setting("POWCKET_E2E_DIR"), "production-"))
    schema = join(dir, "powcket.schema.ts")
    database = join(dir, "data.db")
    copyFileSync(join(REPO, SCHEMA), schema)
  }
  const server = await serve(["start", "--schema", schema, "--database", database, "--port", String(PRODUCTION_PORT)], {
    hasOwner: files !== undefined,
  })
  return { ...server, schema, database }
}

/** Fills in the join form that a join link opened, and waits for the admin to open. */
export async function joinAs(page: Page, link: string, person: { name: string; email: string; password: string }): Promise<void> {
  await page.goto(link)
  await page.getByLabel("Email").fill(person.email)
  await page.getByLabel("Name").fill(person.name)
  await page.getByLabel("Password").fill(person.password)
  await page.getByRole("button", { name: "Join" }).click()
  await expect(page).not.toHaveURL(/\/join/)
}

/** Presses Tab (or Shift+Tab) until `target` has the focus. Only the keyboard moves it there. */
export async function tabTo(page: Page, target: Locator, { back = false, limit = 60 } = {}): Promise<void> {
  for (let presses = 0; presses < limit; presses++) {
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return
    await page.keyboard.press(back ? "Shift+Tab" : "Tab")
  }
  await expect(target).toBeFocused()
}

/**
 * Picks up the focused drag handle with Space and waits until the arrow keys move it. dnd-kit's keyboard sensor shows
 * the drag at once but only listens for keys in a setTimeout, so on a busy CI runner an arrow pressed straight after
 * the hint appeared was lost.
 */
export async function pickUp(page: Page, position: string): Promise<void> {
  await page.keyboard.press("Space")
  await expect(page.getByTestId("move-hint")).toContainText(position)
  // Timers with the same delay run in the order they were set, so this one runs after dnd-kit's.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
}

/** Reads a collection's drafts through the API, as a website with a token would. */
export async function readDrafts(collection: string, token: string): Promise<Array<Record<string, unknown>>> {
  const query = encodeURIComponent(JSON.stringify({ stage: "draft" }))
  const response = await fetch(`${BASE_URL}/api/content/${collection}?q=${query}`, { headers: { authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`Reading ${collection} failed with ${response.status}: ${await response.text()}`)
  return ((await response.json()) as { data: Array<Record<string, unknown>> }).data
}

/** A PNG with a colour gradient. `hue` (0 to 255) tells pictures apart. */
export function picture(width: number, height: number, hue: number): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set([hue, (x * 255) / width, (y * 255) / height], y * (width * 3 + 1) + 1 + x * 3)
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8) // 8 bits, red green blue
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))])
}

/** Uploads a file through the API, and returns it. */
export async function uploadFile(name: string, content: Buffer, token: string): Promise<{ id: string; url: string }> {
  const response = await fetch(`${BASE_URL}/api/files?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: new Uint8Array(content),
  })
  if (!response.ok) throw new Error(`Uploading failed with ${response.status}: ${await response.text()}`)
  return ((await response.json()) as { data: { id: string; url: string } }).data
}

/** The files on screen, in the library or the picker. */
export const filesIn = (within: Page | Locator): Locator => within.getByRole("listbox", { name: "Files" }).getByRole("option")

/** Deletes every file, also those that are used. */
export async function clearLibrary(token: string): Promise<void> {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" }
  const { data } = (await (await fetch(`${BASE_URL}/api/files?limit=100`, { headers })).json()) as { data: { files: { id: string }[] } }
  for (const { id } of data.files) {
    const response = await fetch(`${BASE_URL}/api/files/${id}?force=true`, { method: "DELETE", headers })
    if (!response.ok) throw new Error(`Deleting a file failed with ${response.status}: ${await response.text()}`)
  }
}
