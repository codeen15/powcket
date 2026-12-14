import { existsSync, statSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { parseHtml, type ElementNode, type HtmlNode } from "./html.ts"
import { SiteError, type Problem } from "./problems.ts"

export type SiteConfig = {
  name: string
  /** The live address, without a slash at the end. Only `build` needs it. */
  url: string | undefined
  language: string
  timezone: string
  /** A file in public, for sharing pages that have no image of their own. */
  image: string | undefined
  /** False keeps the whole website out of search engines. */
  index: boolean
  /** Whether images and documents are linked to powcket or copied into the website. */
  files: "link" | "copy"
}
/** `file` is as people see it, such as "site/pages/index.html". */
export type HtmlFile = { file: string; root: ElementNode }
export type PageFile = HtmlFile & {
  /** Such as "/news/[slug]". */
  address: string
  /** The name between brackets, for a page per entry. */
  param: string | undefined
}
export type LayoutFile = { file: string; nodes: HtmlNode[] }
export type SiteFiles = {
  dir: string
  config: SiteConfig
  /** Sorted by file. */
  pages: PageFile[]
  layouts: Map<string, LayoutFile>
  /** By tag. */
  components: Map<string, HtmlFile>
  /** By block type. */
  blocks: Map<string, HtmlFile>
  /** What styles.css holds. */
  styles: string | undefined
  /** Paths inside scripts/ and public/, with /, sorted. */
  scripts: string[]
  public: string[]
}

const CONFIG_KEYS = ["name", "url", "language", "timezone", "image", "index", "files"]
const OWN_IN_PUBLIC = new Set(["files", "scripts", "sitemap.xml", "styles.css"])

/** The site folder next to a schema file, or null if there isn't one. */
export function siteDirOf(schemaPath: string): string | null {
  const dir = join(dirname(schemaPath), "site")
  return existsSync(dir) && statSync(dir).isDirectory() ? dir : null
}

/**
 * Reads a website's folder. Throws a SiteError if it can't be used at all. Otherwise it returns what could be read,
 * next to everything that is wrong with it.
 */
export async function readSite(dir: string): Promise<{ site: SiteFiles; problems: Problem[] }> {
  const name = basename(dir)
  const problems: Problem[] = []
  const at = (file: string, message: string) => void problems.push({ file: `${name}/${file}`, line: 1, column: 1, message })
  const read = async (path: string) => (await readFile(join(dir, path), "utf8")).replace(/^\uFEFF/, "")
  const html = async (path: string) => {
    const parsed = parseHtml(`${name}/${path}`, await read(path))
    problems.push(...parsed.problems)
    return parsed.nodes
  }
  /** The file's one element with this tag, or null after reporting that it isn't one. */
  const single = async (path: string, tag: string, what: string): Promise<ElementNode | null> => {
    const nodes = await html(path)
    const elements = nodes.filter((node) => node.kind === "element")
    const stray = nodes.find((node) => (node.kind === "element" ? node.tag !== tag : node.text.trim() !== ""))
    if (elements.length === 1 && !stray) return elements[0]!
    const wrong = stray ?? elements[1]
    problems.push({ ...(wrong?.place ?? { file: `${name}/${path}`, line: 1, column: 1 }), message: `A ${what} is one <${tag}> with everything inside it.` })
    return null
  }

  const pageFiles = await filesIn(dir, "pages")
  if (pageFiles.length === 0)
    throw new SiteError([{ file: name, line: 1, column: 1, message: `${name}/ has no pages. Run \`powcket site init\` in an empty project to see an example.` }])

  const pages: PageFile[] = []
  const addresses = new Map<string, string>()
  for (const path of pageFiles) {
    const file = `pages/${path}`
    if (!path.endsWith(".html")) {
      at(file, "Only .html files can be in pages.")
      continue
    }
    const parts = path.slice(0, -".html".length).split("/")
    const last = parts.at(-1)!
    if (parts.slice(0, -1).some((part) => /[[\]]/.test(part))) at(file, "Only the file name can have [ ].")
    else if (/[[\]]/.test(last) && !/^\[[A-Za-z_][A-Za-z0-9_]*\]$/.test(last)) at(file, "Only a whole file name can be in [ ], such as [slug].html.")
    const root = await single(file, "pw-page", "page")
    if (!root) continue
    const address = `/${(last === "index" ? parts.slice(0, -1) : parts).join("/")}`
    const same = addresses.get(address.toLowerCase())
    if (same) {
      at(file, `This page has the same address as ${name}/${same}: ${address}`)
      continue
    }
    addresses.set(address.toLowerCase(), file)
    pages.push({ file: `${name}/${file}`, root, address, param: /^\[(.+)\]$/.exec(last)?.[1] })
  }

  const layouts = new Map<string, LayoutFile>()
  for (const path of await filesIn(dir, "layouts")) {
    if (!path.endsWith(".html") || path.includes("/")) at(`layouts/${path}`, "Only .html files can be in layouts, without folders.")
    else layouts.set(path.slice(0, -".html".length), { file: `${name}/layouts/${path}`, nodes: await html(`layouts/${path}`) })
  }

  const components = new Map<string, HtmlFile>()
  const blocks = new Map<string, HtmlFile>()
  for (const path of await filesIn(dir, "components")) {
    const file = `components/${path}`
    if (!path.endsWith(".html")) {
      at(file, "Only .html files can be in components.")
      continue
    }
    const tag = path.slice(0, -".html".length)
    const isBlock = tag.startsWith("blocks/") && !tag.slice("blocks/".length).includes("/")
    if (!isBlock) {
      if (tag.includes("/")) at(file, "Components can't be in folders, except blocks.")
      else if (tag.startsWith("pw-")) at(file, "Names that start with pw- are powcket's.")
      else if (!/^[a-z0-9-]+$/.test(tag)) at(file, "The name of a component has lowercase letters, digits and hyphens, because HTML doesn't keep capitals.")
      else if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(tag))
        at(file, "The name of a component needs a hyphen, such as news-card.html, as HTML requires for names of your own.")
      if (problems.some((problem) => problem.file === `${name}/${file}`)) continue
    }
    const root = await single(file, "pw-component", "component")
    if (!root) continue
    if (isBlock) blocks.set(tag.slice("blocks/".length), { file: `${name}/${file}`, root })
    else components.set(tag, { file: `${name}/${file}`, root })
  }

  const publicFiles = await filesIn(dir, "public")
  for (const path of publicFiles) if (OWN_IN_PUBLIC.has(path.split("/")[0]!)) at(`public/${path}`, "powcket writes this itself.")

  const config = await readConfig(read, existsSync(join(dir, "site.json")), (message) => at("site.json", message))
  const styles = existsSync(join(dir, "styles.css")) ? await read("styles.css") : undefined
  const site: SiteFiles = {
    dir,
    config,
    pages,
    layouts,
    components,
    blocks,
    styles,
    scripts: await filesIn(dir, "scripts"),
    public: publicFiles.filter((path) => !OWN_IN_PUBLIC.has(path.split("/")[0]!)),
  }
  return { site, problems }
}

async function readConfig(read: (path: string) => Promise<string>, exists: boolean, report: (message: string) => void): Promise<SiteConfig> {
  const config: SiteConfig = { name: "", url: undefined, language: "en", timezone: "UTC", image: undefined, index: true, files: "link" }
  if (!exists) {
    report('site/site.json is missing. It needs at least "name".')
    return config
  }
  let input: unknown
  try {
    input = JSON.parse(await read("site.json"))
  } catch (error) {
    report(`This isn't valid JSON: ${(error as Error).message}`)
    return config
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    report('site.json holds an object, such as { "name": "Example" }.')
    return config
  }
  const values = input as Record<string, unknown>
  for (const key of Object.keys(values)) if (!CONFIG_KEYS.includes(key)) report(`"${key}" isn't something site.json has.`)

  const { name, url, language, timezone, image, index, files } = values
  if (typeof name === "string" && name.trim() !== "") config.name = name
  else report('"name" is missing: the name of the website.')
  if (url !== undefined) {
    const parsed = typeof url === "string" && URL.canParse(url) ? new URL(url) : undefined
    if (parsed && /^https?:$/.test(parsed.protocol) && parsed.pathname === "/" && !parsed.search && !parsed.hash && !parsed.username)
      config.url = parsed.origin
    else report('"url" must look like https://www.example.com, without a path.')
  }
  if (language !== undefined) {
    if (typeof language === "string" && isLanguage(language)) config.language = language
    else report('"language" must be a language, such as "en" or "ms".')
  }
  if (timezone !== undefined) {
    if (typeof timezone === "string" && isTimezone(timezone)) config.timezone = timezone
    else report('"timezone" must be a timezone, such as "Asia/Kuala_Lumpur".')
  }
  if (image !== undefined) {
    if (typeof image === "string" && /^[^/\\]/.test(image) && !image.split("/").includes("..")) config.image = image
    else report('"image" must be a file in site/public, such as "share.png".')
  }
  if (index !== undefined) {
    if (typeof index === "boolean") config.index = index
    else report('"index" must be true or false.')
  }
  if (files !== undefined) {
    if (files === "link" || files === "copy") config.files = files
    else report('"files" must be "link" or "copy".')
  }
  return config
}

function isLanguage(text: string): boolean {
  try {
    return Intl.getCanonicalLocales(text).length === 1 && Intl.DateTimeFormat.supportedLocalesOf(text).length === 1
  } catch {
    return false
  }
}

function isTimezone(text: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: text })
    return true
  } catch {
    return false
  }
}

/** Every file in a folder of the website, as paths with /, sorted, without hidden ones. Empty if it doesn't exist. */
async function filesIn(dir: string, folder: string): Promise<string[]> {
  if (!existsSync(join(dir, folder))) return []
  const entries = await readdir(join(dir, folder), { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(join(dir, folder).length + 1).replaceAll("\\", "/"))
    .filter((path) => !path.split("/").some((part) => part.startsWith(".")))
    .sort()
}
