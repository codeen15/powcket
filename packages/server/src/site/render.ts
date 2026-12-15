import type { MediaFile } from "@powcket/schema"
import { toHTML } from "@powcket/sdk/richtext"
import { isAllowedLink } from "@powcket/sdk/richtext"
import type { EntryJson } from "../content/codec.ts"
import type { Reader } from "./content.ts"
import { VOID_TAGS } from "./html.ts"
import type { Part, Path } from "./paths.ts"
import { isPath, type ComponentPlan, type JsonTemplate, type ListQuery, type PagePlan, type SitePlan, type Template, type TemplateAttribute, type Test } from "./plan.ts"
import type { Place, Problem } from "./problems.ts"
import { escapeCss, escapeHtml, formatDate, jsonForScript } from "./values.ts"

export type Rendered = {
  address: string
  entry: EntryJson | undefined
  title: string
  description: string
  /** A file from content, or the name of one in public. */
  image: MediaFile | string | undefined
  date: string | undefined
  redirectFrom: string | undefined
  head: string
  body: string
  /** Links and sources that lead to this website. */
  links: { address: string; place: Place }[]
  /** Every file from content that the page links to, by its address. */
  files: Map<string, MediaFile>
  /** How many <h1> there are. */
  headings: number
  warnings: Problem[]
}
export type RenderOptions = {
  /** Where a file from content is linked. Its own address unless the files are copied. */
  fileUrl?: (file: MediaFile) => string
}

/** The addresses a page file makes: one, or one for each entry that has a value for its address. */
export async function addressesOf(page: PagePlan, reader: Reader): Promise<{ pages: { address: string; entry: EntryJson | undefined }[]; missing: number }> {
  if (!page.each) return { pages: [{ address: page.address, entry: undefined }], missing: 0 }
  const { field, query } = page.each
  const entries = await reader.list(await listRequest(query, async () => undefined))
  const pages = entries.flatMap((entry) => {
    const value = entry[field]
    return typeof value === "string" && value !== "" ? [{ address: page.address.replace(`[${field}]`, value), entry }] : []
  })
  return { pages, missing: entries.length - pages.length }
}

type Frame = {
  values: Map<string, unknown>
  /** What a component call put in its slot, to be drawn where the caller is. */
  slot: { templates: Template[]; frame: Frame } | undefined
  /** A class to add to the outer element of a component. */
  outerClass: string | undefined
}

/** Draws a page, at one of its addresses. */
export async function renderPage(
  plan: SitePlan,
  page: PagePlan,
  at: { address: string; entry: EntryJson | undefined },
  reader: Reader,
  options: RenderOptions = {},
): Promise<Rendered> {
  const fileUrl = options.fileUrl ?? ((file: MediaFile) => file.url)
  const warnings: Problem[] = []
  const links: Rendered["links"] = []
  const files = new Map<string, MediaFile>()
  const scripts = new Set<string>()
  const componentHeads: string[] = []
  const usedComponents = new Set<ComponentPlan>()
  let headings = 0

  const lookup = async (names: string[], frame: Frame): Promise<unknown> => {
    const [first, ...rest] = names as [string, ...string[]]
    let value: unknown
    if (frame.values.has(first)) value = frame.values.get(first)
    else if (plan.singletons.has(first)) value = await reader.singleton(first, plan.singletons.get(first)!)
    else if (first === "site") value = { name: plan.config.name, url: plan.config.url }
    for (const name of rest) value = value != null && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined
    return value ?? undefined
  }

  /** A value as text, without escaping. */
  const asText = (value: unknown, path: Path): string => {
    if (value === undefined || value === null || typeof value === "object") return ""
    if (path.kind === "date" && typeof value === "string") return formatDate(value, path.format ?? "medium", plan.config)
    return String(value)
  }

  const textOf = async (parts: Part[], frame: Frame, each: (text: string, part: Path, n: number) => string = (text) => text): Promise<string> => {
    let text = ""
    for (const [n, part] of parts.entries()) text += isPath(part) ? each(asText(await lookup(part.names, frame), part), part, n) : part
    return text
  }

  const hasValue = (value: unknown): boolean => {
    if (value === undefined || value === null || value === false || value === "") return false
    if (Array.isArray(value)) return value.length > 0
    if (typeof value === "object" && (value as { type?: unknown }).type === "doc") return toHTML(value as never) !== ""
    return true
  }

  const passes = async ({ names, equals, not }: Test, frame: Frame): Promise<boolean> => {
    const value = await lookup(names, frame)
    const yes = equals === undefined ? hasValue(value) : value !== undefined && value !== null && String(value) === equals
    return yes !== not
  }

  async function renderAttribute(attribute: TemplateAttribute, frame: Frame): Promise<string | null> {
    const { name, parts, as, place } = attribute
    if (parts.length === 0) return ` ${name}`
    if (as === "file") {
      const file = (await lookup((parts[0] as Path).names, frame)) as MediaFile | undefined
      if (!file?.url) return null
      const url = fileUrl(file)
      files.set(file.url, file)
      return ` ${name}="${escapeHtml(url)}"`
    }
    const onlyPaths = parts.every(isPath)
    let value: string
    if (as === "address") {
      value = await textOf(parts, frame, (text, _part, n) => (n === 0 ? text : encodeURIComponent(text)))
      const [first] = parts
      if (first !== undefined && isPath(first) && value !== "" && !isAllowedLink(value)) {
        warnings.push({ ...place, message: `{${first.names.join(".")}} is "${value}", which can't be linked to.` })
        return null
      }
      noteLink(value, place)
    } else value = await textOf(parts, frame, (text) => (as === "css" ? escapeCss(text) : text))
    if (onlyPaths && value === "") return null
    return ` ${name}="${escapeHtml(value)}"`
  }

  const noAlt = (place: Place) => void warnings.push({ ...place, message: "This image has no alt text." })
  const noteLink = (address: string, place: Place) => {
    if (/^\/(?!\/)/.test(address)) links.push({ address, place })
  }

  async function renderAttributes(attributes: TemplateAttribute[], frame: Frame, extraClass?: string): Promise<string> {
    let html = ""
    let classDone = extraClass === undefined
    for (const attribute of attributes) {
      if (attribute.name === "class" && extraClass !== undefined) {
        const own = await textOf(attribute.parts, frame)
        html += ` class="${escapeHtml([own, extraClass].filter(Boolean).join(" "))}"`
        classDone = true
        continue
      }
      html += (await renderAttribute(attribute, frame)) ?? ""
    }
    if (!classDone && extraClass) html += ` class="${escapeHtml(extraClass)}"`
    return html
  }

  async function renderAll(templates: Template[], frame: Frame): Promise<string> {
    let html = ""
    let outerClass = frame.outerClass
    for (const template of templates) {
      // Only the outer element of a component gets the class it was given.
      const isOuter = outerClass !== undefined && (template.kind === "element" || template.kind === "image")
      html += await renderOne(template, isOuter ? frame : { ...frame, outerClass: undefined }, isOuter ? outerClass : undefined)
      if (isOuter) outerClass = undefined
    }
    return html
  }

  async function renderOne(template: Template, frame: Frame, extraClass: string | undefined): Promise<string> {
    const inner = { ...frame, outerClass: undefined }
    switch (template.kind) {
      case "text":
        return escapeHtml(await textOf(template.parts, frame))
      case "raw":
        return template.text
      case "richtext":
        return toHTML((await lookup(template.names, frame)) as never)
      case "element": {
        if (template.tag === "h1") headings++
        if (template.tag === "img" && !template.attributes.some((attribute) => attribute.name === "alt")) noAlt(template.place)
        const open = `<${template.tag}${await renderAttributes(template.attributes, frame, extraClass)}>`
        if (VOID_TAGS.has(template.tag)) return open
        return `${open}${await renderAll(template.children, inner)}</${template.tag}>`
      }
      case "image": {
        const file = (await lookup(template.names, frame)) as MediaFile | undefined
        if (!file?.url) return ""
        const has = new Set(template.attributes.map((attribute) => attribute.name))
        let html = `<img${await renderAttributes(template.attributes, frame, extraClass)}`
        if (!has.has("alt")) html += ` alt="${escapeHtml(file.alt ?? "")}"`
        if (!has.has("alt") && !file.alt) noAlt(template.place)
        if (!has.has("width") && file.width) html += ` width="${file.width}"`
        if (!has.has("height") && file.height) html += ` height="${file.height}"`
        return `${html}>`
      }
      case "each": {
        const items = Array.isArray(template.list)
          ? ((await lookup(template.list, frame)) as unknown[] | undefined)
          : await reader.list(await listRequest(template.list, (names) => lookup(names, frame)))
        let html = ""
        for (const item of items ?? []) html += await renderAll(template.body, { ...frame, values: new Map(frame.values).set(template.name, item) })
        return html
      }
      case "if": {
        for (const test of template.tests) if (!(await passes(test, frame))) return ""
        return renderAll(template.body, frame)
      }
      case "component": {
        const component = plan.components.get(template.name)
        if (!component) return ""
        const values = new Map<string, unknown>()
        for (const [name, value] of Object.entries(template.values)) {
          if (typeof value === "boolean") values.set(name, value)
          else if ("path" in value) values.set(name, await lookup(value.path, frame))
          else values.set(name, await textOf(value.text, frame))
        }
        for (const [name, type] of Object.entries(component.takes)) if (type.kind === "boolean" && !values.has(name)) values.set(name, false)
        const className = template.className ? (await textOf(template.className, frame)).trim() : undefined
        const own: Frame = { values, slot: { templates: template.slot, frame: inner }, outerClass: className || undefined }
        if (!usedComponents.has(component)) {
          usedComponents.add(component)
          componentHeads.push(await renderAll(component.head, { ...own, outerClass: undefined }))
        }
        return renderAll(component.body, own)
      }
      case "blocks": {
        let html = ""
        for (const block of ((await lookup(template.names, frame)) as { type?: string }[] | undefined) ?? []) {
          const component = typeof block?.type === "string" ? plan.blocks.get(block.type) : undefined
          if (!component) continue
          const own: Frame = { values: new Map([["block", block]]), slot: undefined, outerClass: undefined }
          if (!usedComponents.has(component)) {
            usedComponents.add(component)
            componentHeads.push(await renderAll(component.head, own))
          }
          html += await renderAll(component.body, own)
        }
        return html
      }
      case "slot": {
        const slot = frame.slot
        if (slot && slot.templates.length > 0) return renderAll(slot.templates, slot.frame)
        return renderAll(template.fallback, inner)
      }
      case "script": {
        const open = `<script${await renderAttributes(template.attributes, frame)}>`
        const { body } = template
        if (typeof body === "string") {
          const html = `${open}${body}</script>`
          if (scripts.has(html)) return ""
          scripts.add(html)
          return html
        }
        if ("json" in body) {
          const value = Array.isArray(body.json)
            ? await lookup(body.json, frame)
            : await reader.list(await listRequest(body.json, (names) => lookup(names, frame)))
          return `${open}${jsonForScript(value ?? null)}</script>`
        }
        return `${open}${jsonForScript(await fillJson(body.linkedData, frame))}</script>`
      }
    }
  }

  /** Linked data with the values of its paths. A value that is only a path keeps its type, and an empty one is left out. */
  async function fillJson(template: JsonTemplate, frame: Frame): Promise<unknown> {
    if (isParts(template)) {
      const [only] = template
      if (template.length === 1 && only !== undefined && isPath(only)) {
        const value = await lookup(only.names, frame)
        if (value && typeof value === "object" && "url" in value) return (value as MediaFile).url
        if (value === undefined || value === null || value === "") return undefined
        return only.kind === "date" ? value : typeof value === "object" ? undefined : value
      }
      return textOf(template, frame)
    }
    if (Array.isArray(template)) return (await Promise.all(template.map((item) => fillJson(item, frame)))).filter((item) => item !== undefined)
    if (template && typeof template === "object") {
      const entries = await Promise.all(Object.entries(template).map(async ([key, value]) => [key, await fillJson(value, frame)] as const))
      return Object.fromEntries(entries.filter(([, value]) => value !== undefined))
    }
    return template
  }

  const frame: Frame = { values: new Map(page.each ? [[page.each.name, at.entry]] : []), slot: undefined, outerClass: undefined }
  const pageBody = await renderAll(page.body, frame)
  const layoutFrame: Frame = { values: new Map(), slot: { templates: [], frame }, outerClass: undefined }
  const html = page.layout ? await renderLayout(page.layout, layoutFrame, pageBody) : pageBody
  const head = [await renderAll(page.head, frame), ...componentHeads]
  const imagePart = page.image[0]
  const image =
    page.image.length === 1 && imagePart !== undefined && isPath(imagePart) && imagePart.kind === "file"
      ? ((await lookup(imagePart.names, frame)) as MediaFile | undefined) || undefined
      : (await textOf(page.image, frame)) || undefined
  if (image && typeof image === "object") files.set(image.url, image)
  const date = page.date[0]
  return {
    address: at.address,
    entry: at.entry,
    title: (await textOf(page.title, frame)).trim(),
    description: (await textOf(page.description, frame)).trim(),
    image,
    date: date && isPath(date) ? ((await lookup(date.names, frame)) as string | undefined) || undefined : undefined,
    redirectFrom: (await textOf(page.redirectFrom, frame)) || undefined,
    head: dedupe(head),
    body: html,
    links,
    files,
    headings,
    warnings,
  }

  /** The layout, with the page where its slot is. */
  async function renderLayout(layout: Template[], frame: Frame, inside: string): Promise<string> {
    const marker = `\u0000powcket-slot-${Math.random()}\u0000`
    const drawn = await renderAll(layout.map((template) => replaceSlot(template, marker)), frame)
    return drawn.replace(marker, () => inside)
  }
}

/** The layout's slot as a marker, so the page drawn before it goes there. */
function replaceSlot(template: Template, marker: string): Template {
  if (template.kind === "slot") return { kind: "raw", text: marker }
  if (template.kind === "element") return { ...template, children: template.children.map((child) => replaceSlot(child, marker)) }
  if (template.kind === "each" || template.kind === "if") return { ...template, body: template.body.map((child) => replaceSlot(child, marker)) }
  if (template.kind === "component") return { ...template, slot: template.slot.map((child) => replaceSlot(child, marker)) }
  return template
}

/** What reading a list asks, with the values of the paths in its filter. */
async function listRequest(query: ListQuery, lookup: (names: string[]) => Promise<unknown>) {
  const fill = async (template: JsonTemplate | undefined): Promise<unknown> => {
    if (isParts(template)) {
      const [only] = template
      if (template.length === 1 && only !== undefined && isPath(only)) {
        const value = await lookup(only.names)
        return value && typeof value === "object" && "id" in value ? (value as { id: unknown }).id : (value ?? null)
      }
      let text = ""
      for (const part of template) text += isPath(part) ? String((await lookup(part.names)) ?? "") : part
      return text
    }
    if (Array.isArray(template)) return Promise.all(template.map(fill))
    if (template && typeof template === "object") return Object.fromEntries(await Promise.all(Object.entries(template).map(async ([key, value]) => [key, await fill(value)])))
    return template
  }
  const { collection, where, orderBy, limit, offset, include } = query
  return {
    collection,
    ...(where !== undefined && { where: await fill(where) }),
    ...(orderBy !== undefined && { orderBy }),
    include,
    limit,
    offset,
  }
}

const isParts = (template: JsonTemplate | undefined): template is Part[] =>
  Array.isArray(template) && template.length > 0 && template.every((item) => typeof item === "string" || (typeof item === "object" && item !== null && "names" in item))

function dedupe(pieces: string[]): string {
  const seen = new Set<string>()
  let html = ""
  for (const piece of pieces.flatMap((one) => one.split(/(?=<(?:meta|link|script|style|base|noscript)[\s>])/))) {
    if (piece === "" || seen.has(piece)) continue
    seen.add(piece)
    html += piece
  }
  return html
}
