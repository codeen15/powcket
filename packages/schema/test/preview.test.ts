import { expect, test } from "vitest"
import { fillPreviewUrl, isWebAddress, parseSchema, previewFields, previewProblem, SchemaError } from "../src/validate.ts"

const fields = { title: { type: "text" }, slug: { type: "slug" }, no: { type: "number" }, body: { type: "richtext" } } as const

test.each(["/", "/news/{slug}", "/p?type=news&slug={slug}#{id}", "https://blog.example.com/{slug}", "http://localhost:3000/{no}", "http://127.0.0.1/", "http://[::1]:3000/"])(
  "%s is fine",
  (url) => expect(previewProblem(url, fields)).toBeNull(),
)

const START = "must start with / or be a complete address"
test.each([
  ["", START],
  ["news/{slug}", START],
  ["//evil.example/{slug}", START],
  ["/\\evil.example/{slug}", START],
  ["/\t/evil.example/{slug}", START],
  ["http://www.example.com/", START],
  ["javascript:alert(1)", START],
  ["https://me:secret@www.example.com/", START],
  ["https://{slug}.example.com/", "can only have fields after the domain"],
  ["/news/{sluug}", 'has no field "sluug"'],
  ["/news/{constructor}", 'has no field "constructor"'],
  ["/news/{body}", `can't use "body": only text, slug, select, number and date fields fit in an address`],
  ["/news/{slug", "has a { or } that isn't around a field name"],
  ["/news/{}", "has a { or } that isn't around a field name"],
])("%j: %s", (url, problem) => expect(previewProblem(url, fields)).toContain(problem))

test("values are encoded, and zero is a value", () => {
  expect(fillPreviewUrl("/n/{title}/{no}", { title: "a/b? #1 報", no: 0 })).toEqual({ address: "/n/a%2Fb%3F%20%231%20%E5%A0%B1/0" })
  expect(fillPreviewUrl("/n/{title}/{slug}", { title: "", slug: null })).toEqual({ missing: ["title", "slug"] })
  expect(fillPreviewUrl("/n/{title}/{title}", {})).toEqual({ missing: ["title"] })
})

test("a value of dots can't lead to another page, and half a character is no error", () => {
  expect(fillPreviewUrl("/n/{title}/x", { title: ".." })).toEqual({ missing: ["title"] })
  expect(fillPreviewUrl("/n/{title}", { title: "a\ud800" })).toEqual({ address: "/n/a%EF%BF%BD" })
})

test("names the fields it uses, each once", () => {
  expect(previewFields("/{a}/{b}?x={a}")).toEqual(["a", "b"])
  expect(previewFields("/")).toEqual([])
})

// Addresses go into the admin's security policy, where these would mean something else.
test("a web address has a plain host name", () => {
  for (const host of ["a;sandbox", "a,default-src", "*", "*.example.com", "a'b", "a$b"]) {
    const address = `https://${host}`
    expect(URL.canParse(address) && isWebAddress(new URL(address)), address).toBe(false)
    expect(previewProblem(`${address}/x`, {}), address).not.toBeNull()
  }
  for (const host of ["my_site.example-1.com:8443", "[2001:db8::1]", "bücher.example", "192.168.1.5"]) expect(isWebAddress(new URL(`https://${host}`)), host).toBe(true)
})

test("only https, or http on this computer, is a web address", () => {
  const ok = (url: string) => isWebAddress(new URL(url))
  expect(["https://a.example", "http://localhost:3000", "http://127.0.0.1", "http://[::1]"].map(ok)).toEqual([true, true, true, true])
  expect(["http://a.example", "http://localhost.evil.example", "ftp://localhost", "javascript:1"].map(ok)).toEqual([false, false, false, false])
})

const schema = (previewUrl: string) => ({
  collections: { news: { id: "c_news", previewUrl, fields: { slug: { id: "f_slug", type: "slug" } } } },
  singletons: { home: { id: "s_home", previewUrl: "/", fields: {} } },
})
test("a schema keeps its preview pages, and reports a wrong one", () => {
  const { entities } = parseSchema(schema("/news/{slug}"))
  expect([entities.get("news")!.previewUrl, entities.get("home")!.previewUrl]).toEqual(["/news/{slug}", "/"])
  try {
    parseSchema(schema("/news/{sluug}"))
    expect.unreachable()
  } catch (error) {
    expect((error as SchemaError).issues).toEqual([{ path: "collections.news.previewUrl", message: 'has no field "sluug"' }])
  }
})
