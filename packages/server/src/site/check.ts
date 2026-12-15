import type { ParsedEntity, ParsedSchema } from "@powcket/schema/validate"
import { parseQuery } from "../content/query.ts"
import { ApiError } from "../errors.ts"
import type { Attribute, ElementNode, HtmlNode, TextNode } from "./html.ts"
import { parsePath, parseText, type Part, type Path } from "./paths.ts"
import {
  isPath,
  type ComponentPlan,
  type ComponentValue,
  type JsonTemplate,
  type ListQuery,
  type PagePlan,
  type SitePlan,
  type Template,
  type TemplateAttribute,
  type Test,
} from "./plan.ts"
import { didYouMean, type Place, type Problem } from "./problems.ts"
import type { HtmlFile, SiteFiles } from "./read.ts"
import { addNeeds, describeType, exampleField, resolvePath, sameType, type Include, type Origin, type Scope, type ValueType } from "./types.ts"
import { ADDRESS_ATTRIBUTES } from "./values.ts"

const LIST_OPTIONS = ["pw-where", "pw-sort", "pw-limit", "pw-offset"]
const KNOWN_PW = ["pw-each", "pw-if", "pw-unless", ...LIST_OPTIONS, "pw-json"]
const PAGE_ATTRIBUTES = ["layout", "each", "title", "description", "image", "date", "type", "noindex", "redirect-from", "pw-where"]
const PROP_TYPES: Record<string, ValueType["kind"]> = { text: "text", number: "number", boolean: "boolean", date: "date", media: "file", richtext: "richtext" }
/** Elements that formatted text can't be inside, because it holds paragraphs and lists. */
const PHRASING = new Set("p h1 h2 h3 h4 h5 h6 span a b strong i em small label button caption summary q cite code".split(" "))
/** Elements that end a paragraph where they start. */
const BLOCK_TAGS = new Set(
  "address article aside blockquote details dialog div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul".split(
    " ",
  ),
)
const EACH = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s+in\s+(\S+)\s*$/
/** Something that looks like a path, in an attribute whose value is JavaScript. */
const PATH_IN_SCRIPT = /\{\s*[A-Za-z_]\w*(\.\w+)*\s*(\|\s*\w*\s*)?\}/
const noOrigin = (root: Include): Origin => ({ root, path: [], links: 0, blocks: "no" })

/** What a piece of a page is checked in. */
type Context = {
  scope: Scope
  /** Tags of the elements around it, nearest last. */
  around: string[]
  /** <pw-head> may only be at the top of a file. */
  top: boolean
  /** Whether <pw-slot> may be used, and how many were. */
  slots: { allowed: boolean; count: number }
  head: Template[]
}
type Allowed = (path: Path, type: ValueType) => string | null

/** Checks a website against the content types, and works out every query its pages need. */
export function checkSite(site: SiteFiles, schema: ParsedSchema): { plan: SitePlan; problems: Problem[] } {
  const problems: Problem[] = []
  const report = (place: Place, message: string) => void problems.push({ ...place, message })
  const plan: SitePlan = { config: site.config, styles: site.styles, pages: [], components: new Map(), blocks: new Map(), singletons: new Map() }
  const singletonOrigin = (name: string): Origin => {
    if (!plan.singletons.has(name)) plan.singletons.set(name, {})
    return noOrigin(plan.singletons.get(name)!)
  }
  const resolve = (scope: Scope, names: string[]) => resolvePath(schema, scope, names, singletonOrigin)
  const collections = [...schema.entities.values()].filter((entity) => entity.kind === "collection")
  const collectionNamed = (name: string) => collections.find((entity) => entity.name === name)
  const isTaken = (scope: Scope, name: string) => scope.has(name) || schema.entities.has(name) || name === "site"
  const siteName = site.dir.replaceAll("\\", "/").split("/").at(-1)!

  // ---- Paths

  function parse(text: string, placeOf: (part: string) => Place): Part[] {
    const { parts, problems: wrong } = parseText(text)
    for (const { part, message } of wrong) report(placeOf(part), message)
    return parts
  }

  /** Checks the paths among `parts`. `allowed` says why a path can't lead to its type here, or null. */
  function checkParts(parts: Part[], scope: Scope, placeOf: (part: string) => Place, allowed: Allowed): void {
    for (const part of parts) {
      if (!isPath(part)) continue
      const found = resolve(scope, part.names)
      if (typeof found === "string") report(placeOf(part.source), found)
      else {
        part.kind = found.type.kind
        const wrong = formatProblem(part, found.type) ?? allowed(part, found.type)
        if (wrong) report(placeOf(part.source), wrong)
      }
    }
  }

  const formatProblem = (path: Path, type: ValueType) =>
    path.format !== undefined && type.kind !== "date" ? `A format only works on a date, and "${path.names.at(-1)}" is ${describeType(type)}.` : null

  /** Why something can't be shown as text, or null. */
  function notText(path: Path, type: ValueType): string | null {
    const written = `{${path.names.join(".")}}`
    switch (type.kind) {
      case "text":
      case "number":
      case "date":
        return null
      case "file":
        return `${written} is a file. Use it in src or href.`
      case "boolean":
        return `${written} is yes or no. Use it in pw-if.`
      case "entries":
      case "blocks":
        return `${written} is a list. Use pw-each="item in ${path.names.join(".")}".`
      case "entry":
        return `${written} is ${describeType(type)}. Show one of its fields, such as {${path.names.join(".")}.${exampleField(type.entity)}}.`
      case "block":
        return `${written} is a block. Show one of its fields, such as {${path.names.join(".")}.id}.`
      case "json":
        return `${written} is JSON. Use it in a script with pw-json.`
      case "richtext":
        return `${written} is formatted text, which can't be in an attribute.`
    }
  }

  /** Text that can only hold text, such as a title. */
  function textParts(text: string, scope: Scope, place: Place): Part[] {
    const parts = parse(text, () => place)
    checkParts(parts, scope, () => place, notText)
    return parts
  }

  /** The names of a value that is exactly one path, or null. */
  function onePath(text: string): string[] | null {
    const { parts, problems: wrong } = parseText(text.trim())
    const [only] = parts
    return wrong.length === 0 && parts.length === 1 && only !== undefined && isPath(only) && only.format === undefined ? only.names : null
  }

  function resolveAt(scope: Scope, names: string[], place: Place) {
    const found = resolve(scope, names)
    if (typeof found === "string") return (report(place, found), null)
    return found
  }

  // ---- Lists and conditions

  function parseEach(value: string, scope: Scope, place: Place): { name: string; source: string } | null {
    const match = EACH.exec(value)
    if (!match) return (report(place, `pw-each looks like "post in posts".`), null)
    if (isTaken(scope, match[1]!)) return (report(place, `"${match[1]}" is already a name here. Choose another.`), null)
    return { name: match[1]!, source: match[2]! }
  }

  /** A list of a collection, with its filter, order, limit and offset. */
  function collectionList(entity: ParsedEntity, options: Map<string, Attribute>, scope: Scope): ListQuery {
    const query: ListQuery = { collection: entity.name, where: undefined, orderBy: undefined, limit: undefined, offset: 0, include: {} }
    const where = options.get("pw-where")
    if (where) {
      try {
        query.where = jsonTemplate(JSON.parse(where.value), scope, where.place, notText)
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        report(where.place, `pw-where isn't valid JSON: ${error.message}`)
      }
    }
    const sort = options.get("pw-sort")
    if (sort) {
      const items = sort.value.split(",").map((item) => item.trim())
      if (items.some((item) => !/^-?[A-Za-z_]\w*$/.test(item))) report(sort.place, "pw-sort takes fields, such as -publishedAt, title.")
      else query.orderBy = Object.fromEntries(items.map((item) => (item.startsWith("-") ? [item.slice(1), "desc"] : [item, "asc"])))
    }
    const limit = options.get("pw-limit")
    if (limit) {
      if (/^\s*\d+\s*$/.test(limit.value) && Number(limit.value) >= 1) query.limit = Number(limit.value)
      else report(limit.place, "pw-limit must be a whole number, 1 or more.")
    }
    const offset = options.get("pw-offset")
    if (offset) {
      if (/^\s*\d+\s*$/.test(offset.value)) query.offset = Number(offset.value)
      else report(offset.place, "pw-offset must be a whole number, 0 or more.")
    }
    // The API checks the filter and the order. A path in a filter stands for a value of its type.
    try {
      parseQuery(schema, entity, { where: sample(query.where, scope), orderBy: query.orderBy })
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      for (const issue of error.issues) {
        const [option, ...rest] = issue.path.split(".")
        const isSort = option === "orderBy"
        report((isSort ? sort : where)!.place, `In ${isSort ? "pw-sort" : "pw-where"}, "${rest.join(".") || option}" ${issue.message}.`)
      }
    }
    return query
  }

  function sample(template: JsonTemplate | undefined, scope: Scope): unknown {
    if (isParts(template)) {
      const [only] = template
      if (template.length === 1 && only !== undefined && isPath(only)) {
        const found = resolve(scope, only.names)
        const kind = typeof found === "string" ? "text" : found.type.kind
        return kind === "number" ? 1 : kind === "boolean" ? true : kind === "date" ? "2026-01-01" : "x"
      }
      return template.map((part) => (isPath(part) ? "x" : part)).join("")
    }
    if (Array.isArray(template)) return template.map((item) => sample(item, scope))
    if (template && typeof template === "object") return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, sample(value, scope)]))
    return template
  }

  /** JSON whose text may hold paths. */
  function jsonTemplate(value: unknown, scope: Scope, place: Place, allowed: Allowed): JsonTemplate {
    if (typeof value === "string") {
      const parts = parse(value, () => place)
      checkParts(parts, scope, () => place, allowed)
      return parts
    }
    if (Array.isArray(value)) return value.map((item) => jsonTemplate(item, scope, place, allowed))
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonTemplate(item, scope, place, allowed)]))
    return value as JsonTemplate
  }

  /** The entries of a list and what each one is, or null after reporting why there is none. */
  function listOf(source: string, options: Map<string, Attribute>, scope: Scope, place: Place) {
    const collection = !scope.has(source) && !source.includes(".") ? collectionNamed(source) : undefined
    if (collection) {
      const list = collectionList(collection, options, scope)
      return { list, variable: { type: { kind: "entry", entity: collection } as ValueType, origin: noOrigin(list.include) } }
    }
    for (const [name, option] of options) report(option.place, `${name} only works on a list of a collection.`)
    const names = parsePath(source)
    if (!names) return (report(place, `pw-each looks like "post in posts".`), null)
    const found = resolve(scope, names)
    if (typeof found === "string") {
      const unknown = names.length === 1 && found.startsWith("Nothing here is called")
      const known = collections.map((entity) => entity.name)
      report(place, unknown ? `There is no collection "${source}", and nothing here is called that.${didYouMean(source, known)}` : found)
      return null
    }
    if (found.type.kind === "entries") return { list: names, variable: { type: { kind: "entry", entity: found.type.entity } as ValueType, origin: found.origin } }
    if (found.type.kind === "blocks") return { list: names, variable: { type: { ...found.type, kind: "block" } as ValueType, origin: found.origin } }
    report(place, `"${names.at(-1)}" is ${describeType(found.type)}. pw-each needs a collection, blocks, or a relation with many.`)
    return null
  }

  function testOf(attribute: Attribute, not: boolean, scope: Scope): Test | null {
    const [left = "", right] = attribute.value.split("==")
    const names = parsePath(left)
    if (!names) return (report(attribute.place, `${attribute.name} takes a path without braces, such as ${attribute.name}="post.cover".`), null)
    const found = resolveAt(scope, names, attribute.place)
    if (!found) return null
    const equals = right?.trim()
    if (equals !== undefined) {
      const name = names.at(-1)!
      const choices = choicesOf(names, scope)
      const { type } = found
      if (choices && !choices.includes(equals)) report(attribute.place, `"${equals}" isn't one of the choices for "${name}": ${choices.join(", ")}.`)
      else if (type.kind === "number" && (equals === "" || !Number.isFinite(Number(equals))))
        report(attribute.place, `"${name}" is a number, and "${equals}" isn't one.`)
      else if (type.kind === "boolean" && equals !== "true" && equals !== "false")
        report(attribute.place, `"${name}" is yes or no, so compare it with true or false.`)
      else if (!["text", "number", "boolean", "date"].includes(type.kind))
        report(attribute.place, `"${name}" is ${describeType(type)}, so it can't be compared.`)
    }
    return { names, equals, not }
  }

  /** The choices of the select field a path ends at, if it does. */
  function choicesOf(names: string[], scope: Scope): readonly string[] | undefined {
    if (names.length < 2) return undefined
    const found = resolve(scope, names.slice(0, -1))
    if (typeof found === "string") return undefined
    const last = names.at(-1)!
    const fields = found.type.kind === "entry" ? [found.type.entity.fields.get(last)] : found.type.kind === "block" ? found.type.types.map((block) => block.fields.get(last)) : []
    const select = fields.find((field) => field?.type === "select")
    return select?.type === "select" ? select.options : undefined
  }

  // ---- Elements

  function build(nodes: HtmlNode[], context: Context): Template[] {
    return nodes.flatMap((node) => (node.kind === "text" ? buildText(node, context) : buildElement(node, context)))
  }

  function buildText(node: TextNode, context: Context): Template[] {
    if (node.raw) return [{ kind: "raw", text: node.text }]
    const templates: Template[] = []
    let text: Part[] = []
    for (const part of parse(node.text, node.placeOf)) {
      if (!isPath(part)) {
        text.push(part)
        continue
      }
      const found = resolve(context.scope, part.names)
      if (typeof found === "string") {
        report(node.placeOf(part.source), found)
        continue
      }
      part.kind = found.type.kind
      if (found.type.kind === "richtext" && part.format === undefined) {
        const inside = context.around.findLast((tag) => PHRASING.has(tag))
        if (inside) report(node.placeOf(part.source), `{${part.names.join(".")}} is formatted text, which can't be inside <${inside}>. Use a <div>.`)
        if (text.length > 0) templates.push({ kind: "text", parts: text })
        text = []
        templates.push({ kind: "richtext", names: part.names })
        continue
      }
      const wrong = formatProblem(part, found.type) ?? notText(part, found.type)
      if (wrong) report(node.placeOf(part.source), wrong)
      text.push(part)
    }
    if (text.length > 0) templates.push({ kind: "text", parts: text })
    return templates
  }

  function buildElement(node: ElementNode, context: Context): Template[] {
    const attributes = new Map(node.attributes.map((attribute) => [attribute.name, attribute]))
    for (const attribute of node.attributes)
      if (attribute.name.startsWith("pw-") && !KNOWN_PW.includes(attribute.name))
        report(attribute.place, `There is no ${attribute.name}.${didYouMean(attribute.name, KNOWN_PW)}`)

    let scope = context.scope
    let wrap = (inner: Template[]): Template[] => inner
    const each = attributes.get("pw-each")
    const options = new Map(LIST_OPTIONS.flatMap((name) => (attributes.has(name) ? [[name, attributes.get(name)!] as const] : [])))
    if (each) {
      const parsed = parseEach(each.value, scope, each.place)
      const list = parsed ? listOf(parsed.source, options, scope, each.place) : null
      if (parsed && list) {
        scope = new Map(scope).set(parsed.name, list.variable)
        wrap = (inner) => [{ kind: "each", name: parsed.name, list: list.list, body: inner }]
      }
    } else if (!attributes.has("pw-json")) for (const [name, option] of options) report(option.place, `${name} only works next to pw-each.`)

    const tests = (["pw-if", "pw-unless"] as const).flatMap((name) => {
      const attribute = attributes.get(name)
      return attribute ? (testOf(attribute, name === "pw-unless", scope) ?? []) : []
    })
    const bare = buildBare(node, { ...context, scope })
    return wrap(tests.length > 0 ? [{ kind: "if", tests, body: bare }] : bare)
  }

  /** An element without its pw-each, pw-if and pw-unless. */
  function buildBare(node: ElementNode, context: Context): Template[] {
    const inside = (): Context => ({ ...context, around: [...context.around, node.tag], top: false })
    switch (node.tag) {
      case "pw-head":
        if (!context.top) report(node.place, "<pw-head> goes at the top of a page, layout or component.")
        else {
          for (const inner of node.children) if (inner.kind === "element" && inner.tag === "title") report(inner.place, "Use title on <pw-page>.")
          const children = node.children.filter((inner) => inner.kind === "element" && inner.tag !== "title")
          context.head.push(...build(children, inside()))
        }
        return []
      case "pw-slot":
        if (!context.slots.allowed) report(node.place, "<pw-slot> only works in a layout or a component.")
        context.slots.count++
        return [{ kind: "slot", fallback: build(node.children, inside()) }]
      case "pw-blocks":
        return blocksOf(node, context)
      case "script":
        return [scriptOf(node, context)]
    }
    if (node.tag.startsWith("pw-")) return (report(node.place, `There is no <${node.tag}>.`), [])
    if (node.tag.includes("-") && !isForeign(node, context)) return componentCall(node, context)
    const attributes = attributesOf(node, context.scope)
    const src = node.tag === "img" ? attributes.find((attribute) => attribute.name === "src" && attribute.as === "file") : undefined
    const [part] = src?.parts ?? []
    if (src && part !== undefined && isPath(part))
      return [{ kind: "image", names: part.names, attributes, place: node.place }]
    return [{ kind: "element", tag: node.tag, attributes, children: build(node.children, inside()), place: node.place }]
  }

  /** SVG and MathML have names with hyphens of their own, such as <font-face>. */
  const isForeign = (node: ElementNode, context: Context) => context.around.includes("svg") || context.around.includes("math")

  function attributesOf(node: ElementNode, scope: Scope): TemplateAttribute[] {
    return node.attributes.flatMap((attribute): TemplateAttribute[] => {
      const { name, value, bare, place } = attribute
      if (name.startsWith("pw-")) return []
      if (bare) return [{ name, parts: [], as: "text", place }]
      if (/^on/.test(name) || name === "srcdoc") {
        if (PATH_IN_SCRIPT.test(value)) report(place, `Content can't be used in ${name}. Use pw-json in a script.`)
        return [{ name, parts: [value], as: "text", place }]
      }
      // The browser decodes a javascript: address before running it, so encoding content can't keep it text.
      if (ADDRESS_ATTRIBUTES.has(name) && /^\s*javascript:/i.test(value)) {
        if (PATH_IN_SCRIPT.test(value)) report(place, "Content can't be used in a javascript: address. Use pw-json in a script.")
        return [{ name, parts: [value], as: "text", place }]
      }
      // An empty value is kept, as in alt="", which isn't the same as no alt.
      const parts = value === "" ? [""] : parse(value, () => place)
      let as: TemplateAttribute["as"] = name === "style" ? "css" : ADDRESS_ATTRIBUTES.has(name) ? "address" : "text"
      checkParts(parts, scope, () => place, (path, type) => {
        if (type.kind !== "file") return notText(path, type)
        if (parts.length !== 1 || !(ADDRESS_ATTRIBUTES.has(name) || name === "content" || name === "srcset")) return `{${path.names.join(".")}} is a file, so it has to be the whole address.`
        as = "file"
        return null
      })
      return [{ name, parts, as, place }]
    })
  }

  function scriptOf(node: ElementNode, context: Context): Template {
    const attributes = attributesOf(node, context.scope)
    const text = node.children.map((inner) => (inner.kind === "text" ? inner.text : "")).join("")
    const json = node.attributes.find((attribute) => attribute.name === "pw-json")
    const type = node.attributes.find((attribute) => attribute.name === "type")?.value.trim().toLowerCase()
    if (json) {
      const options = new Map(LIST_OPTIONS.flatMap((name) => node.attributes.filter((attribute) => attribute.name === name).map((attribute) => [name, attribute] as const)))
      const source = json.value.trim()
      const collection = !context.scope.has(source) && !source.includes(".") ? collectionNamed(source) : undefined
      if (collection) {
        const query = collectionList(collection, options, context.scope)
        for (const field of collection.fields.values()) if (field.type === "media") query.include[field.name] = true
        return { kind: "script", attributes, body: { json: query }, place: node.place }
      }
      for (const [name, option] of options) report(option.place, `${name} only works on a list of a collection.`)
      const names = parsePath(source)
      if (!names) report(json.place, 'pw-json takes a collection or a path, such as pw-json="jobs".')
      const found = names ? resolveAt(context.scope, names, json.place) : null
      if (found?.origin && found.type.kind === "entry") {
        const files = Object.fromEntries([...found.type.entity.fields.values()].filter((field) => field.type === "media").map((field) => [field.name, true as const]))
        const wrong = addNeeds(found.origin, files)
        if (wrong) report(json.place, wrong)
      }
      return { kind: "script", attributes, body: { json: names ?? [] }, place: node.place }
    }
    if (type === "application/ld+json") {
      try {
        const value: unknown = JSON.parse(text)
        const first = node.children[0]
        const place = first?.kind === "text" ? first.place : node.place
        const linkedData = jsonTemplate(value, context.scope, place, (path, found) => (found.kind === "file" ? null : notText(path, found)))
        return { kind: "script", attributes, body: { linkedData }, place: node.place }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        report(node.place, `This isn't valid JSON: ${error.message}`)
      }
    }
    return { kind: "script", attributes, body: text, place: node.place }
  }

  function blocksOf(node: ElementNode, context: Context): Template[] {
    const of = node.attributes.find((attribute) => attribute.name === "of")
    const names = of ? parsePath(of.value) : null
    if (!of || !names) return (report(of?.place ?? node.place, 'pw-blocks takes a blocks field, such as of="page.body".'), [])
    const found = resolveAt(context.scope, names, of.place)
    if (!found) return []
    if (found.type.kind !== "blocks") return (report(of.place, `pw-blocks needs a blocks field, and "${names.at(-1)}" is ${describeType(found.type)}.`), [])
    for (const block of found.type.types) {
      const plan = blockPlans.get(block.name)
      if (!plan) {
        report(node.place, `There is no ${siteName}/components/blocks/${block.name}.html, and "${found.type.in}" can have a ${block.name}.`)
        continue
      }
      const wrong = found.origin && addNeeds(found.origin, plan.needs.block ?? {})
      if (wrong) report(node.place, wrong)
    }
    return [{ kind: "blocks", names }]
  }

  function componentCall(node: ElementNode, context: Context): Template[] {
    const plan = componentPlans.get(node.tag)
    if (!plan) {
      if (!inCircle.has(node.tag))
        report(node.place, `There is no component <${node.tag}>.${didYouMean(node.tag, site.components.keys(), (name) => `<${name}>`)}`)
      return []
    }
    const values: Record<string, ComponentValue> = {}
    let className: Part[] | undefined
    for (const { name, written, value, place } of node.attributes) {
      if (name.startsWith("pw-")) continue
      if (written !== name) {
        report(place, `"${written}" has to be lowercase, because HTML doesn't keep capitals in attributes.`)
        continue
      }
      if (name === "class") {
        className = textParts(value, context.scope, place)
        if (plan.outer === null) report(place, `<${node.tag}> has more than one outer element, so a class can't be added to it.`)
        continue
      }
      const type = plan.takes[name]
      if (!type) {
        report(place, `<${node.tag}> doesn't take "${name}". It takes ${listed(Object.keys(plan.takes))}.`)
        continue
      }
      const passed = passValue(node.tag, name, type, value, context.scope, place, plan.needs[name] ?? {})
      if (passed !== null) values[name] = passed
    }
    if (context.around.includes("p") && plan.outer && BLOCK_TAGS.has(plan.outer))
      report(node.place, `<${node.tag}> starts with <${plan.outer}>, which can't be inside <p>: HTML ends the paragraph before it.`)
    const slot = build(node.children, { ...context, around: [...context.around, node.tag], top: false })
    return [{ kind: "component", name: node.tag, values, className, slot, place: node.place }]
  }

  function passValue(tag: string, name: string, type: ValueType, value: string, scope: Scope, place: Place, needs: Include): ComponentValue | null {
    const wanted = describeType(type)
    if (type.kind === "boolean" && value.trim() === "") return true
    const names = onePath(value)
    if (type.kind === "text") {
      const found = names ? resolve(scope, names) : null
      if (found && typeof found !== "string" && !["text", "number", "date"].includes(found.type.kind))
        return (report(place, `<${tag}> takes text as ${name}, and {${names!.join(".")}} is ${describeType(found.type)}.`), null)
      return { text: textParts(value, scope, place) }
    }
    if (!names) {
      if (type.kind === "number" && value.trim() !== "" && Number.isFinite(Number(value))) return { text: [value.trim()] }
      if (type.kind === "boolean" && (value === "true" || value === "false")) return value === "true"
      const example = type.kind === "entry" ? `{${name}}` : `{post.${name}}`
      return (report(place, `<${tag}> takes ${wanted} as ${name}. Pass it as ${name}="${example}".`), null)
    }
    const found = resolveAt(scope, names, place)
    if (!found) return null
    if (!sameType(found.type, type)) return (report(place, `<${tag}> takes ${wanted} as ${name}, and {${names.join(".")}} is ${describeType(found.type)}.`), null)
    const wrong = found.origin && addNeeds(found.origin, needs)
    if (wrong) report(place, wrong)
    return { path: names }
  }

  // ---- Components, each after those it uses

  const usesOf = (nodes: HtmlNode[]): string[] =>
    nodes.flatMap((node) => (node.kind === "element" ? [...(site.components.has(node.tag) ? [node.tag] : []), ...usesOf(node.children)] : []))
  const inCircle = new Set<string>()
  const order: string[] = []
  const visit = (name: string, trail: string[]) => {
    if (order.includes(name) || inCircle.has(name)) return
    const at = trail.indexOf(name)
    if (at !== -1) {
      const circle = trail.slice(at)
      const first = circle.toSorted()[0]!
      const from = circle.indexOf(first)
      const shown = [...circle.slice(from), ...circle.slice(0, from), first]
      for (const member of circle) inCircle.add(member)
      report(site.components.get(first)!.root.place, `<${first}> uses itself: ${shown.join(" → ")}.`)
      return
    }
    for (const used of usesOf(site.components.get(name)!.root.children)) visit(used, [...trail, name])
    if (!inCircle.has(name)) order.push(name)
  }
  for (const name of [...site.components.keys()].sort()) visit(name, [])

  const componentPlans = new Map<string, ComponentPlan>()
  const blockPlans = new Map<string, ComponentPlan>()

  function componentPlan(file: HtmlFile, takes: Record<string, ValueType>, isBlock: boolean): ComponentPlan {
    const needs: Record<string, Include> = {}
    const scope = new Map(
      Object.entries(takes).map(([name, type]) => {
        const root: Include = (needs[name] = {})
        // A block's relations and files only need its blocks field to be included. The path gives that a place to be noted.
        const origin: Origin | null = type.kind === "entry" ? noOrigin(root) : isBlock ? { ...noOrigin(root), path: ["block"], blocks: "at" } : null
        return [name, { type, origin }] as const
      }),
    )
    const head: Template[] = []
    const body = build(file.root.children, { scope, around: [], top: true, slots: { allowed: !isBlock, count: 0 }, head })
    const outer = file.root.children.filter((node) => node.kind === "element" || node.text.trim() !== "")
    const [only] = outer
    const single = outer.length === 1 && only?.kind === "element" && !only.tag.startsWith("pw-") ? only.tag : null
    return { file: file.file, takes, body, head, needs, outer: single }
  }

  for (const name of order) {
    const file = site.components.get(name)!
    const takes: Record<string, ValueType> = {}
    for (const { name: taken, written, value, place } of file.root.attributes) {
      const kind = PROP_TYPES[value.trim()]
      const collection = collectionNamed(value.trim())
      if (written !== taken) report(place, `"${written}" has to be lowercase, because HTML doesn't keep capitals in attributes.`)
      else if (taken === "class") report(place, `"class" is added to the outer element by itself. Choose another name.`)
      else if (taken.startsWith("pw-") || isTaken(new Map(), taken)) report(place, `"${taken}" is already a name here. Choose another.`)
      else if (kind) takes[taken] = { kind } as ValueType
      else if (collection) takes[taken] = { kind: "entry", entity: collection }
      else {
        const known = [...collections.map((entity) => entity.name), ...Object.keys(PROP_TYPES)]
        report(
          place,
          `"${value}" isn't a collection or a type. Use the name of a collection, or text, number, boolean, date, media or richtext.${didYouMean(value.trim(), known)}`,
        )
      }
    }
    componentPlans.set(name, componentPlan(file, takes, false))
  }
  for (const [name, file] of site.blocks) {
    const block = schema.blocks.get(name)
    if (!block) report(file.root.place, `There is no block type "${name}" in the content types.${didYouMean(name, schema.blocks.keys())}`)
    else blockPlans.set(name, componentPlan(file, { block: { kind: "block", types: [block], in: name } }, true))
  }
  plan.components = componentPlans
  plan.blocks = blockPlans

  // ---- Layouts and pages

  const layoutPlans = new Map<string, { body: Template[]; head: Template[] }>()
  for (const [name, layout] of site.layouts) {
    const head: Template[] = []
    const slots = { allowed: true, count: 0 }
    const body = build(layout.nodes, { scope: new Map(), around: [], top: true, slots, head })
    if (slots.count !== 1)
      report({ file: layout.file, line: 1, column: 1 }, slots.count === 0 ? "A layout needs <pw-slot></pw-slot> where the page goes." : "A layout has one <pw-slot>.")
    layoutPlans.set(name, { body, head })
  }

  for (const page of site.pages) {
    const attributes = new Map(page.root.attributes.map((attribute) => [attribute.name, attribute]))
    for (const attribute of page.root.attributes)
      if (!PAGE_ATTRIBUTES.includes(attribute.name)) report(attribute.place, `<pw-page> has no "${attribute.name}".${didYouMean(attribute.name, PAGE_ATTRIBUTES)}`)
    const value = (name: string) => attributes.get(name)?.value ?? ""
    const placeOf = (name: string) => attributes.get(name)?.place ?? page.root.place

    let scope: Scope = new Map()
    let each: PagePlan["each"]
    const eachAttribute = attributes.get("each")
    if (eachAttribute && !page.param) report(eachAttribute.place, "each is for a page per entry, which is named after a field, such as [slug].html.")
    else if (!eachAttribute && page.param) report(page.root.place, `A page named [${page.param}].html needs each, such as each="post in posts".`)
    else if (eachAttribute && page.param) {
      const parsed = parseEach(eachAttribute.value, scope, eachAttribute.place)
      const collection = parsed ? collectionNamed(parsed.source) : undefined
      if (parsed && !collection)
        report(eachAttribute.place, `There is no collection "${parsed.source}".${didYouMean(parsed.source, collections.map((entity) => entity.name))}`)
      if (parsed && collection) {
        const field = collection.fields.get(page.param)
        if (page.param !== "id" && !field) report(eachAttribute.place, `"${collection.name}" has no field "${page.param}".`)
        else if (page.param !== "id" && field?.type !== "slug") report(eachAttribute.place, "Only a slug field or id can be in an address.")
        const options = new Map(attributes.has("pw-where") ? [["pw-where", attributes.get("pw-where")!] as const] : [])
        const query = collectionList(collection, options, scope)
        each = { name: parsed.name, field: page.param, query }
        scope = new Map([[parsed.name, { type: { kind: "entry", entity: collection }, origin: noOrigin(query.include) }]])
      }
    }
    if (!eachAttribute && attributes.has("pw-where")) report(placeOf("pw-where"), "pw-where only works next to each.")

    let layout: { body: Template[]; head: Template[] } | undefined
    const layoutName = attributes.get("layout")
    if (layoutName && layoutName.value !== "none") {
      layout = layoutPlans.get(layoutName.value)
      if (!layout) report(layoutName.place, `There is no layout "${layoutName.value}".${didYouMean(layoutName.value, site.layouts.keys())}`)
    } else if (!layoutName) layout = layoutPlans.get("main")

    const type = value("type") || "website"
    if (type !== "website" && type !== "article") report(placeOf("type"), 'type is "website" or "article".')
    const image = parse(value("image"), () => placeOf("image"))
    checkParts(image, scope, () => placeOf("image"), (path, found) => (found.kind === "file" && image.length === 1 ? null : notText(path, found)))
    let date: Part[] = []
    if (attributes.has("date")) {
      const names = onePath(value("date"))
      const found = names ? resolveAt(scope, names, placeOf("date")) : null
      if (!names) report(placeOf("date"), 'date needs a date, such as date="{post.day}".')
      else if (found && found.type.kind !== "date") report(placeOf("date"), `date needs a date, and {${names.join(".")}} is ${describeType(found.type)}.`)
      else if (found) date = [{ names, format: "iso", source: value("date").trim(), kind: "date" }]
    }

    const head: Template[] = []
    const body = build(page.root.children, { scope, around: [], top: true, slots: { allowed: false, count: 0 }, head })
    plan.pages.push({
      file: page.file,
      address: page.address,
      place: page.root.place,
      each,
      layout: layout?.body,
      body,
      head: [...(layout?.head ?? []), ...head],
      title: textParts(value("title"), scope, placeOf("title")),
      description: textParts(value("description"), scope, placeOf("description")),
      image,
      date,
      redirectFrom: textParts(value("redirect-from"), scope, placeOf("redirect-from")),
      type: type === "article" ? "article" : "website",
      noindex: attributes.has("noindex"),
    })
  }
  return { plan, problems }
}

const isParts = (template: JsonTemplate | undefined): template is Part[] =>
  Array.isArray(template) && template.every((item) => typeof item === "string" || (typeof item === "object" && item !== null && "names" in item))

/** "a, b and c" */
function listed(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "nothing") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}
