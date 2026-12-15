import { createHash } from "node:crypto"
import type { MediaFile } from "@powcket/schema"
import type { PagePlan, SitePlan } from "./plan.ts"
import { sortProblems, type Place, type Problem, formatProblem } from "./problems.ts"
import type { SiteConfig } from "./read.ts"
import type { Rendered } from "./render.ts"
import { escapeHtml, jsonForScript } from "./values.ts"

/** `files` gives where a file from content is linked. `bodyEnd` is added at the end of the body, by `dev`. */
export type Extras = { files(url: string): string; bodyEnd?: string }
type Built = { page: PagePlan; rendered: Rendered }

/** "/news/kopi-o" with every part encoded, as links and the sitemap need it. */
export function encodeAddress(address: string): string {
  return address.split("/").map(encodeURIComponent).join("/")
}

/** The complete address of a page or a file of this website, or undefined without the website's address. */
const absolute = (config: SiteConfig, address: string) => (config.url === undefined ? undefined : `${config.url}${encodeAddress(address)}`)

/** The whole HTML document for a page. */
export function toDocument(plan: SitePlan, page: PagePlan, rendered: Rendered, extras: Extras): string {
  const { config } = plan
  const title = rendered.title || config.name
  const { description } = rendered
  const url = absolute(config, rendered.address)
  const image = imageAddress(config, rendered.image ?? config.image, extras)
  const tags: string[] = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${escapeHtml(title)}</title>`,
  ]
  const meta = (attribute: "name" | "property", name: string, content: string | undefined) => {
    if (content) tags.push(`<meta ${attribute}="${name}" content="${escapeHtml(content)}">`)
  }
  meta("name", "description", description)
  if (page.noindex || !config.index) meta("name", "robots", "noindex")
  if (url) tags.push(`<link rel="canonical" href="${escapeHtml(url)}">`)
  meta("property", "og:title", title)
  meta("property", "og:description", description)
  meta("property", "og:type", page.type)
  meta("property", "og:url", url)
  meta("property", "og:image", image)
  meta("property", "og:site_name", config.name)
  meta("name", "twitter:card", image ? "summary_large_image" : "summary")
  if (plan.styles !== undefined) tags.push(`<link rel="stylesheet" href="/styles.css?v=${createHash("sha256").update(plan.styles).digest("hex").slice(0, 8)}">`)

  const entry = rendered.entry
  const data =
    page.type === "article"
      ? {
          "@context": "https://schema.org",
          "@type": "Article",
          headline: title,
          description: description || undefined,
          image: image ? [image] : undefined,
          datePublished: rendered.date ?? stringOf(entry?.publishedAt),
          dateModified: stringOf(entry?.updatedAt),
        }
      : rendered.address === "/"
        ? { "@context": "https://schema.org", "@type": "WebSite", name: config.name, url: absolute(config, "/") }
        : undefined
  if (data) tags.push(`<script type="application/ld+json">${jsonForScript(data)}</script>`)
  if (rendered.head) tags.push(rendered.head)

  return `<!DOCTYPE html>
<html lang="${escapeHtml(config.language)}">
<head>
${tags.join("\n")}
</head>
<body>
${rendered.body}${extras.bodyEnd ?? ""}
</body>
</html>
`
}

const stringOf = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined)

/** The complete address of a page's image: a file from content, or one in public. */
function imageAddress(config: SiteConfig, image: MediaFile | string | undefined, extras: Extras): string | undefined {
  if (image === undefined || image === "") return undefined
  const address = typeof image === "string" ? `/${image.replace(/^\/+/, "")}` : extras.files(image.url)
  return /^https?:\/\//.test(address) ? address : absolute(config, address)
}

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }

/** The pages that go in the sitemap, with when their entry last changed. */
export function sitemapEntries(config: SiteConfig, pages: Built[]): { address: string; changed: string | undefined }[] {
  if (!config.index) return []
  return pages
    .filter(({ page, rendered }) => !page.noindex && rendered.address !== "/404")
    .map(({ rendered }) => ({ address: rendered.address, changed: stringOf(rendered.entry?.updatedAt) }))
    .sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0))
}

export function sitemap(config: SiteConfig, pages: { address: string; changed: string | undefined }[]): string {
  const escape = (text: string) => text.replace(/[&<>"']/g, (character) => XML_ESCAPES[character]!)
  const urls = pages.map(({ address, changed }) => {
    const lastmod = changed ? `<lastmod>${escape(changed)}</lastmod>` : ""
    return `<url><loc>${escape(`${config.url ?? ""}${encodeAddress(address)}`)}</loc>${lastmod}</url>\n`
  })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("")}</urlset>\n`
}

export function robots(config: SiteConfig): string {
  if (!config.index) return "User-agent: *\nDisallow: /\n"
  return `User-agent: *\nAllow: /\n${config.url ? `\nSitemap: ${config.url}/sitemap.xml\n` : ""}`
}

/** A page at an old address, which sends people and search engines to the new one. */
export function redirectPage(config: SiteConfig, to: string): string {
  const href = escapeHtml(encodeAddress(to))
  const canonical = absolute(config, to)
  return `<!DOCTYPE html>
<html lang="${escapeHtml(config.language)}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(config.name)}</title>
<meta http-equiv="refresh" content="0; url=${href}">
${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">\n` : ""}<meta name="robots" content="noindex">
</head>
<body>
<p>This page has moved to <a href="${href}">${escapeHtml(to)}</a>.</p>
</body>
</html>
`
}

/** What search engines would like better. `known` has every address of this website: pages, scripts, and what is in public. */
export function siteWarnings(pages: Built[], known: ReadonlySet<string>): Problem[] {
  const warnings: Problem[] = []
  const warn = (place: Place, message: string) => void warnings.push({ ...place, message })
  const addresses = new Set([...known, ...pages.map(({ rendered }) => rendered.address)])
  for (const { rendered } of pages) if (rendered.redirectFrom) addresses.add(rendered.redirectFrom)

  // Per page file: a page per entry says which of its pages.
  const byFile = new Map<PagePlan, Rendered[]>()
  for (const { page, rendered } of pages) byFile.set(page, [...(byFile.get(page) ?? []), rendered])
  for (const [page, all] of byFile) {
    const missing = (what: string, without: Rendered[]) => {
      if (without.length === 0) return
      if (!page.each) warn(page.place, `This page has no ${what}.`)
      else warn(page.place, `${without.length === 1 ? "1 page has" : `${without.length} pages have`} no ${what}: ${listed(without.map((one) => one.address))}.`)
    }
    missing("title", all.filter((one) => one.title === ""))
    missing("description", all.filter((one) => one.description === "" && one.address !== "/404"))
    for (const { headings } of all)
      if (headings !== 1) warn(page.place, `This page has ${headings === 0 ? "no" : headings} <h1>. Search engines expect one.`)
  }

  const byTitle = new Map<string, Built[]>()
  for (const built of pages) if (built.rendered.title) byTitle.set(built.rendered.title, [...(byTitle.get(built.rendered.title) ?? []), built])
  for (const [title, same] of byTitle) {
    if (same.length < 2) continue
    const sorted = same.toSorted((a, b) => (a.rendered.address < b.rendered.address ? -1 : 1))
    warn(sorted[0]!.page.place, `${same.length} pages have the title "${title}": ${listed(sorted.map(({ rendered }) => rendered.address))}.`)
  }

  for (const { rendered } of pages) {
    for (const link of rendered.links) if (!addresses.has(normalize(link.address))) warn(link.place, `There is no page at ${link.address}.`)
    warnings.push(...rendered.warnings)
  }

  const seen = new Set<string>()
  return sortProblems(
    warnings.filter((warning) => {
      const key = formatProblem(warning)
      return !seen.has(key) && seen.add(key)
    }),
  )
}

/** A link as an address of this website: without its query and part, decoded, and without a slash at the end. */
function normalize(link: string): string {
  const path = link.replace(/[?#].*$/, "")
  const decoded = path
    .split("/")
    .map((part) => {
      try {
        return decodeURIComponent(part)
      } catch {
        return part
      }
    })
    .join("/")
  return decoded.length > 1 ? decoded.replace(/\/+$/, "") : decoded
}

/** "a, b and c", with at most five. */
function listed(names: string[]): string {
  const shown = names.length > 5 ? [...names.slice(0, 5), `${names.length - 5} more`] : names
  return shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`
}
