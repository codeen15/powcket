import { execFileSync, execSync, spawn, type ChildProcess } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { request } from "@playwright/test"
import { OWNER, ownerState, powcket, REPO, serve, type Server } from "../../../apps/admin/e2e/support.ts"

/** Where `powcket dev` runs. */
export const CMS = "http://127.0.0.1:4470"
/** Where the website runs, with `next start`. */
export const SITE = "http://127.0.0.1:4471"
export const SITE_DIR = resolve(import.meta.dirname, "..")
const NEXT = join(SITE_DIR, "node_modules/next/dist/bin/next")

/**
 * Runs `powcket dev` on a copy of the site's schema, so the builder never changes the committed file, with an owner,
 * the seed content, a webhook to the site and the site's address for previews. Then builds the site and runs it with
 * `next start`, so its pages are kept and only webhooks refresh them. The tests read the copy's folder, database and
 * schema from the same settings as the admin's tests (see support.ts). The returned function stops both servers and
 * removes the folder.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  execSync("pnpm --filter admin build", { cwd: REPO, stdio: "inherit" })

  const dir = mkdtempSync(join(tmpdir(), "powcket-site-e2e-"))
  const schema = join(dir, "powcket.schema.ts")
  const database = join(dir, "data.db")
  copyFileSync(join(SITE_DIR, "powcket.schema.ts"), schema)
  Object.assign(process.env, { POWCKET_E2E_DIR: dir, POWCKET_E2E_DATABASE: database, POWCKET_E2E_SCHEMA: schema })

  let cms: Server | undefined
  let site: ChildProcess | undefined
  const teardown = async () => {
    await stopSite(site)
    await cms?.stop()
    rmSync(dir, { recursive: true, force: true })
  }

  try {
    cms = await serve(["dev", "--schema", schema, "--database", database, "--port", new URL(CMS).port])

    // The owner joins through the API, and the tests start from their session.
    const api = await request.newContext({ baseURL: CMS, extraHTTPHeaders: { origin: CMS } })
    const code = new URL(cms.joinUrl).searchParams.get("code")
    await check(api.post("/api/auth/join", { data: { code, ...OWNER } }))
    await api.storageState({ path: ownerState() })

    const write = powcket("token", "create", "site e2e seed", "--scope", "write")
    const read = powcket("token", "create", "site e2e website", "--scope", "read")
    execFileSync(process.execPath, ["seed.ts"], {
      cwd: SITE_DIR,
      env: { ...process.env, POWCKET_URL: CMS, POWCKET_TOKEN: write },
      stdio: "inherit",
    })

    const { secret } = await check<{ secret: string }>(api.post("/api/webhooks", { data: { name: "Website", url: `${SITE}/api/revalidate` } }))
    await check(api.put("/api/settings/preview", { data: { url: SITE } }))
    await api.dispose()

    const env = {
      ...process.env,
      POWCKET_URL: CMS,
      POWCKET_TOKEN: read,
      NEXT_PUBLIC_POWCKET_URL: CMS,
      POWCKET_WEBHOOK_SECRET: secret,
      NEXT_TELEMETRY_DISABLED: "1",
    }
    execFileSync(process.execPath, [NEXT, "build"], { cwd: SITE_DIR, env, stdio: "inherit" })
    // In its own process group, so stopping it stops what it starts too.
    site = spawn(process.execPath, [NEXT, "start", "--port", new URL(SITE).port, "--hostname", "127.0.0.1"], {
      cwd: SITE_DIR,
      env,
      stdio: "inherit",
      detached: process.platform !== "win32",
    })
    await waitFor(SITE, site)
  } catch (error) {
    await teardown()
    throw error
  }
  return teardown
}

/** Waits for a request's success, and gives what it answered in `data`. */
async function check<T>(response: Promise<{ ok(): boolean; status(): number; url(): string; text(): Promise<string> }>): Promise<T> {
  const answer = await response
  const text = await answer.text()
  if (!answer.ok()) throw new Error(`${answer.url()} answered ${answer.status()}: ${text}`)
  return (JSON.parse(text) as { data: T }).data
}

/** Waits until the website answers. */
async function waitFor(url: string, site: ChildProcess): Promise<void> {
  const until = Date.now() + 30_000
  while (Date.now() < until) {
    if (site.exitCode !== null) throw new Error(`next start stopped with code ${site.exitCode}`)
    if (await fetch(url).then((response) => response.ok, () => false)) return
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`The website at ${url} wasn't ready in time`)
}

/** Sends Ctrl+C to the website and what it started, and kills them if they haven't stopped 5 seconds later. */
async function stopSite(site: ChildProcess | undefined): Promise<void> {
  if (!site?.pid || site.exitCode !== null || site.signalCode !== null) return
  const signal = (name: NodeJS.Signals) => {
    try {
      if (process.platform === "win32") site.kill(name)
      else process.kill(-site.pid!, name)
    } catch {
      // It stopped already.
    }
  }
  const exited = new Promise((resolve) => site.once("exit", resolve))
  signal("SIGINT")
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
  if (site.exitCode === null && site.signalCode === null) signal("SIGKILL")
}
