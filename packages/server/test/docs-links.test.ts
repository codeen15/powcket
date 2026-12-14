import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const ROOT = fileURLToPath(new URL("../../../", import.meta.url))
/** Where the package READMEs point on GitHub. They have to stand alone on npm, so they can't link to files. */
const GITHUB = /^https:\/\/github\.com\/codeen15\/powcket\/(?:blob|tree)\/main\/?/

/** The Markdown files users read: the README, the guides, the package READMEs and the examples' READMEs. */
function docFiles(): string[] {
  const markdown = (folder: string) =>
    readdirSync(join(ROOT, folder), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => `${folder}/${entry.name}`)
  const readmes = (folder: string) =>
    readdirSync(join(ROOT, folder), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(ROOT, folder, entry.name, "README.md")))
      .map((entry) => `${folder}/${entry.name}/README.md`)
  // docs/superpowers is planning for the project itself, not something a user reads.
  return ["README.md", "CONTRIBUTING.md", "CHANGELOG.md", ...markdown("docs"), ...readmes("packages"), ...readmes("examples")]
}

/** The text without fenced code, where a line starting with # is a comment and not a heading. */
function withoutFences(text: string): string {
  return text.replace(/^( {0,3})(```|~~~)[^\n]*\n[\s\S]*?^\1\2[^\n]*$/gm, "")
}

/** The text without fenced code and inline code, so an example that shows a link isn't checked. */
function withoutCode(text: string): string {
  return withoutFences(text).replace(/(`+)[^`\n]+?\1/g, "")
}

/** The anchor GitHub gives a heading: lowercase, without punctuation, spaces as hyphens. */
export function slugOf(heading: string): string {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*~]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\-_ ]/gu, "")
    .replaceAll(" ", "-")
}

/** Every anchor a file has. A heading that repeats gets -1, -2 and so on. */
function anchorsOf(text: string): Set<string> {
  const seen = new Map<string, number>()
  const anchors = new Set<string>()
  for (const [, heading] of withoutFences(text).matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gm)) {
    const slug = slugOf(heading!)
    const count = seen.get(slug) ?? 0
    seen.set(slug, count + 1)
    anchors.add(count === 0 ? slug : `${slug}-${count}`)
  }
  // An HTML anchor, such as <a id="name">, works as well.
  for (const [, id] of text.matchAll(/<a\s[^>]*?(?:id|name)="([^"]+)"/g)) anchors.add(id!)
  return anchors
}

/** The targets of Markdown links, reference definitions, and the `src` and `srcset` of HTML images and sources. */
function targetsOf(text: string): string[] {
  const body = withoutCode(text)
  const targets: string[] = []
  for (const [, target] of body.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) targets.push(target!)
  for (const [, target] of body.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s+.*)?$/gm)) targets.push(target!)
  for (const [, value] of body.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g)) {
    // A srcset may list several images, each with a size after it.
    for (const part of value!.split(",")) targets.push(part.trim().split(/\s+/)[0]!)
  }
  return targets
}

/** What is wrong with the links in one file, as sentences. */
export function brokenLinks(file: string, read: (path: string) => string | undefined = (path) => readFileSync(path, "utf8")): string[] {
  const problems: string[] = []
  const folder = dirname(join(ROOT, file))
  const anchorCache = new Map<string, Set<string>>()
  const anchors = (path: string) => {
    if (!anchorCache.has(path)) anchorCache.set(path, anchorsOf(read(path) ?? ""))
    return anchorCache.get(path)!
  }

  for (const target of targetsOf(read(join(ROOT, file)) ?? "")) {
    const github = GITHUB.exec(target)
    if (!github && /^[a-z][a-z0-9+.-]*:/i.test(target)) continue // https:, mailto: and the like
    if (target.startsWith("//")) continue
    const [withoutHash, hash] = splitOnce(github ? target.slice(github[0].length) : target, "#")
    const [rawPath] = splitOnce(withoutHash, "?")
    let path: string
    let fragment: string | undefined
    try {
      path = decodeURIComponent(rawPath)
      fragment = hash === undefined ? undefined : decodeURIComponent(hash)
    } catch {
      problems.push(`${file}: "${target}" is not a valid address`)
      continue
    }
    const absolute = path === "" && !github ? join(ROOT, file) : resolve(github ? ROOT : folder, path)
    if (relative(ROOT, absolute).startsWith("..")) {
      problems.push(`${file}: "${target}" leads out of the repository`)
      continue
    }
    if (!existsSync(absolute)) {
      problems.push(`${file}: "${target}" points to ${relative(ROOT, absolute).split(sep).join("/")}, which doesn't exist`)
      continue
    }
    if (fragment && absolute.endsWith(".md") && statSync(absolute).isFile() && !anchors(absolute).has(fragment.toLowerCase()))
      problems.push(`${file}: "${target}" has no heading for #${fragment}`)
  }
  return problems
}

function splitOnce(text: string, separator: string): [string, string | undefined] {
  const at = text.indexOf(separator)
  return at < 0 ? [text, undefined] : [text.slice(0, at), text.slice(at + 1)]
}

describe("links in the docs", () => {
  const files = docFiles()

  it("covers the files people read", () => {
    for (const expected of ["README.md", "CONTRIBUTING.md", "CHANGELOG.md", "docs/README.md", "docs/getting-started.md", "docs/sdk.md"])
      expect(files).toContain(expected)
    for (const name of ["schema", "sdk", "server"]) expect(files).toContain(`packages/${name}/README.md`)
    expect(files).toContain("examples/next-site/README.md")
    expect(files.some((file) => file.includes("superpowers"))).toBe(false)
  })

  it.each(files)("%s has no broken link", (file) => {
    expect(brokenLinks(file)).toEqual([])
  })

  describe("the check itself", () => {
    const text = [
      "# Title",
      "## What happens to your content",
      "## `powcket dev` and more",
      "## Saved, saved",
      "## Saved, saved",
      "[ok](#what-happens-to-your-content) [also ok](#powcket-dev-and-more) [second](#saved-saved-1)",
      "[bad](#nothing-here) [missing](docs/missing.md) [fine](README.md#title)",
      "[outside](https://example.com/#nope) [github](https://github.com/codeen15/powcket/blob/main/README.md#nope)",
      "<img src=\"docs/missing.svg\">",
      "```",
      "[in code](docs/in-code.md)",
      "```",
    ].join("\n")
    const read = (path: string) => (path.endsWith("README.md") ? text : undefined)

    it("finds a missing file, a missing heading and a missing image, and ignores code and other sites", () => {
      expect(brokenLinks("README.md", read)).toEqual([
        'README.md: "#nothing-here" has no heading for #nothing-here',
        'README.md: "docs/missing.md" points to docs/missing.md, which doesn\'t exist',
        'README.md: "https://github.com/codeen15/powcket/blob/main/README.md#nope" has no heading for #nope',
        'README.md: "docs/missing.svg" points to docs/missing.svg, which doesn\'t exist',
      ])
    })

    it("gives headings the anchors GitHub gives them", () => {
      expect(slugOf("Saving…")).toBe("saving")
      expect(slugOf("[Tokens](tokens.md) and `scopes`")).toBe("tokens-and-scopes")
      expect(slugOf("A domain for files")).toBe("a-domain-for-files")
      expect(slugOf("Set POWCKET_PUBLIC_URL")).toBe("set-powcket_public_url")
    })
  })
})
