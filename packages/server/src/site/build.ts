import type { MediaFile } from "@powcket/schema"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { CliError } from "../cli/output.ts"
import { isSafeToHost } from "../files/inspect.ts"
import { checkSite } from "./check.ts"
import { createReader } from "./content.ts"
import { openOutput, type Output } from "./output.ts"
import { SiteError, sortProblems, type Place, type Problem } from "./problems.ts"
import { readSite } from "./read.ts"
import { addressesOf, renderPage, type Rendered } from "./render.ts"
import { redirectPage, robots, sitemap, sitemapEntries, siteWarnings, toDocument } from "./seo.ts"
import { isLocalFile, type SiteContent } from "./sources.ts"
import type { PagePlan } from "./plan.ts"

export type BuildResult = { pages: number; warnings: Problem[]; ms: number }

/** Cloudflare Pages refuses larger files. */
const LARGEST_FILE = 25 * 1024 * 1024
/** What Windows can't have in a file name. */
const NOT_IN_FILE_NAMES = /[<>:"|?*\\\x00-\x1f]/

/** Where a page goes: / is index.html, /404 is 404.html and /about is about/index.html. */
export const pathOf = (address: string): string =>
  address === "/" ? "index.html" : address === "/404" ? "404.html" : `${address.slice(1)}/index.html`

/** Where a copied file goes, and its address on the website. */
/** Text with %-codes decoded, or undefined when a % isn't part of a code. */
const decoded = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text)
  } catch {
    return undefined
  }
}
const copiedPath = (file: MediaFile) => {
  const name = file.url.split("/").at(-1)!
  return `files/${file.id}/${decoded(name) ?? name}`
}

/**
 * Builds the website into `out`, which is only replaced if everything worked, and with `strict`, if there are no
 * warnings. Throws a SiteError with every problem found.
 */
export async function buildSite(options: { siteDir: string; out: string; strict: boolean; content: SiteContent; signal?: AbortSignal }): Promise<BuildResult> {
  const { siteDir, out, strict, content, signal } = options
  const started = performance.now()
  signal?.throwIfAborted()
  const { site, problems: readProblems } = await readSite(siteDir)
  const { config } = site
  if (config.url === undefined)
    readProblems.push({ file: "site/site.json", line: 1, column: 1, message: 'site/site.json needs "url", the address the website will have, such as https://www.example.com.' })
  const { plan, problems } = checkSite(site, content.schema)
  if (readProblems.length + problems.length > 0) throw new SiteError([...readProblems, ...problems])

  const copy = config.files === "copy"
  /** Whether a file goes into the website. One that could run script there stays on powcket, which only lets it be downloaded. */
  const copies = (file: MediaFile) => copy && isSafeToHost(copiedPath(file))
  const fileUrl = (file: MediaFile) => (copies(file) ? `/${copiedPath(file)}` : file.url)
  const reader = createReader(content.source)
  const warnings: Problem[] = []
  const errors: Problem[] = []
  const warn = (place: Place, message: string) => void warnings.push({ ...place, message })

  const output = await openOutput(out)
  try {
    const built: { page: PagePlan; rendered: Rendered }[] = []
    const files = new Map<string, { file: MediaFile; place: Place }>()
    const lowercase = new Map<string, string>()
    for (const page of plan.pages) {
      signal?.throwIfAborted()
      const { pages, missing } = await addressesOf(page, reader)
      if (missing > 0 && page.each) {
        const { collection } = page.each.query
        const field = page.each.field
        warn(page.place, missing === 1 ? `1 entry of "${collection}" has no ${field}, so it has no page.` : `${missing} entries of "${collection}" have no ${field}, so they have no page.`)
      }
      for (const at of pages) {
        const same = lowercase.get(at.address.toLowerCase())
        if (same !== undefined) {
          const message =
            same === at.address
              ? `Two pages would be at ${at.address}. Change the ${page.each?.field ?? "address"} of one of them.`
              : `${same} and ${at.address} would be the same file on Windows and macOS. Change one of their ${page.each?.field ?? "address"}s.`
          errors.push({ ...page.place, message })
          continue
        }
        lowercase.set(at.address.toLowerCase(), at.address)
        signal?.throwIfAborted()
        const rendered = await renderPage(plan, page, at, reader, { fileUrl })
        for (const file of rendered.files.values()) if (!files.has(file.url)) files.set(file.url, { file, place: page.place })
        built.push({ page, rendered })
        if (errors.length === 0) await output.write(pathOf(at.address), toDocument(plan, page, rendered, { files: (url) => fileUrl(files.get(url)?.file ?? ({ url } as MediaFile)) }), page.place)
      }
    }

    const redirects = new Set<string>()
    for (const { page, rendered } of built) {
      const written = rendered.redirectFrom
      if (written === undefined) continue
      // Copied from a browser, an old address is often %-encoded. Hosts decode it before looking for the file.
      const from = decoded(written)
      if (!written.startsWith("/") || written.startsWith("//"))
        errors.push({ ...page.place, message: `redirect-from has to be an address on this website, starting with /, and it is "${written}".` })
      else if (from === undefined) warn(page.place, `${written} has a % that isn't part of a code, so there is no page there.`)
      else if (from.split("/").some((part) => part === "." || part === ".."))
        errors.push({ ...page.place, message: `redirect-from can't have . or .. in it, and it is "${written}".` })
      else if (lowercase.has(from.toLowerCase()) || lowercase.has(from.replace(/\/+$/, "").toLowerCase() || "/"))
        errors.push({ ...page.place, message: `${from} is the address of a page, so it can't send people to ${rendered.address}.` })
      else if (NOT_IN_FILE_NAMES.test(from)) warn(page.place, `${from} can't be a file name on Windows, so there is no page there.`)
      else if (errors.length === 0) {
        redirects.add(from)
        await output.write(pathOf(from.replace(/\/+$/, "")), redirectPage(config, rendered.address), page.place)
      }
    }
    if (errors.length > 0) throw new SiteError(errors)

    const local = copy ? undefined : [...files.values()].find(({ file }) => isLocalFile(file.url))
    if (local)
      throw new CliError(
        `Images and documents would be linked to ${new URL(local.file.url, "http://127.0.0.1").origin}, which only this computer can reach. Set a files domain in Settings, give --public-url, build with --url, or set "files": "copy" in site.json.`,
      )

    const known = new Set<string>([...redirects, "/styles.css", "/sitemap.xml", "/robots.txt"])
    if (copy) {
      for (const { file, place } of files.values()) {
        signal?.throwIfAborted()
        if (!copies(file)) {
          if (isLocalFile(file.url))
            warn(place, `${file.name} could run script on the website, so it isn't copied, and its address on powcket only works on this computer. Set a files domain in Settings, or give --public-url.`)
          continue
        }
        const path = copiedPath(file)
        known.add(`/${path}`)
        if (file.size > LARGEST_FILE) warn(place, `${file.name} is ${Math.round(file.size / 1024 / 1024)} MB, and Cloudflare Pages refuses files over 25 MB.`)
        const bytes = await content.openFile(file)
        if (bytes) await output.write(path, bytes, place)
        else warn(place, `${file.name} is gone from storage, so /${path} is missing.`)
      }
    }
    await copyFiles(output, siteDir, site.public, "public", "", known)
    await copyFiles(output, siteDir, site.scripts, "scripts", "scripts/", known)
    const here = { file: "site/site.json", line: 1, column: 1 }
    if (site.styles !== undefined) await output.write("styles.css", await readFile(join(siteDir, "styles.css")), here)
    await output.write("sitemap.xml", sitemap(config, sitemapEntries(config, built)), here)
    if (!site.public.includes("robots.txt")) await output.write("robots.txt", robots(config), here)

    const all = sortProblems([...warnings, ...siteWarnings(built, known)])
    signal?.throwIfAborted()
    if (strict && all.length > 0) await output.discard()
    else await output.finish()
    return { pages: built.length, warnings: all, ms: performance.now() - started }
  } catch (error) {
    await output.discard()
    throw error
  }
}

/** Copies files as they are, from a folder of the site to a place in the output. */
async function copyFiles(output: Output, siteDir: string, paths: string[], folder: string, to: string, known: Set<string>) {
  for (const path of paths) {
    known.add(`/${to}${path}`)
    await output.write(`${to}${path}`, await readFile(join(siteDir, folder, ...path.split("/"))), { file: `site/${folder}/${path}`, line: 1, column: 1 })
  }
}
