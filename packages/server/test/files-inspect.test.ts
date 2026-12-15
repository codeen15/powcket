import { expect, test } from "vitest"
import { cleanName, detectType, imageSize, isSafeToHost, kindOf, opensInBrowser } from "../src/files/inspect.ts"
import { avif, gif, heic, jpeg, pdf, png, text, tiff, webp } from "./images.ts"

test.each([
  ["Team Photo.JPG", "team-photo.jpg"],
  ["Café Menu.PDF", "cafe-menu.pdf"],
  ["報告 2026.pdf", "2026.pdf"],
  ["報告.pdf", "file.pdf"],
  [".env", "env"],
  ["no-extension", "no-extension"],
  ["../../etc/passwd", "etc-passwd"],
  ["..\\..\\boot.ini", "boot.ini"],
  ["_thumb.webp", "thumb.webp"],
  ["", "file"],
  ["...", "file"],
  ["a..b.png", "a.b.png"],
  ["archive.tar.gz", "archive.tar.gz"],
  // Windows opens a device for these, whatever the extension.
  ["con.png", "file-con.png"],
  ["LPT1", "file-lpt1"],
])("cleanName(%j) is %j", (original, clean) => expect(cleanName(original)).toBe(clean))

test("cleanName keeps the extension of a long name", () => {
  const name = cleanName(`${"a".repeat(300)}.jpeg`)
  expect(name).toHaveLength(100)
  expect(name.endsWith("a.jpeg")).toBe(true)
})

test.each([
  ["photo.txt", png(2, 3), "image/png"],
  ["photo", jpeg(2, 3), "image/jpeg"],
  ["photo", gif(2, 3), "image/gif"],
  ["photo", webp.VP8(2, 3), "image/webp"],
  ["photo", avif(2, 3), "image/avif"],
  ["photo.jpg", heic(), "image/heic"],
  ["scan.tif", tiff(), "image/tiff"],
  ["paper", pdf(), "application/pdf"],
  // The name promises something the bytes aren't.
  ["photo.png", text("<html>"), "application/octet-stream"],
  ["photo.heic", text("<html>"), "application/octet-stream"],
  ["paper.pdf", text("<html>"), "application/octet-stream"],
  ["logo.svg", text("<svg"), "image/svg+xml"],
  ["page.HTML", text("<html>"), "text/html"],
  ["notes.txt", text("hi"), "text/plain"],
  ["clip.mp4", text("...."), "video/mp4"],
  ["a.exe", text("MZ"), "application/octet-stream"],
  ["constructor", text("x"), "application/octet-stream"],
  ["a.constructor", text("x"), "application/octet-stream"],
])("%j with its bytes is %3$s", (name, head, type) => expect(detectType(name, head)).toBe(type))

const samples: [string, string, Uint8Array][] = [
  ["PNG", "image/png", png(300, 200)],
  ["GIF", "image/gif", gif(300, 200)],
  ["JPEG", "image/jpeg", jpeg(300, 200)],
  ["JPEG held upright", "image/jpeg", jpeg(300, 200, 3)],
  ["WebP VP8", "image/webp", webp.VP8(300, 200)],
  ["WebP VP8L", "image/webp", webp.VP8L(300, 200)],
  ["WebP VP8X", "image/webp", webp.VP8X(300, 200)],
  ["AVIF", "image/avif", avif(300, 200)],
]
test.each(samples)("reads the size of a %s", (_name, type, head) =>
  expect(imageSize(type, head)).toEqual({ width: 300, height: 200 }),
)

test.each([5, 6, 7, 8])("a JPEG with orientation %i is turned", (orientation) => {
  for (const order of ["II", "MM"] as const)
    expect(imageSize("image/jpeg", jpeg(300, 200, orientation, order))).toEqual({ width: 200, height: 300 })
})
test("an AVIF shown with a quarter turn is turned", () => {
  expect(imageSize("image/avif", avif(300, 200, 1))).toEqual({ width: 200, height: 300 })
  expect(imageSize("image/avif", avif(300, 200, 2))).toEqual({ width: 300, height: 200 })
})

test.each(samples)("a cut off or damaged %s never throws", (_name, type, head) => {
  expect(imageSize(type, head.slice(0, 8))).toBeNull()
  for (let length = 0; length < head.length; length++) imageSize(type, head.slice(0, length))
  for (let at = 0; at < head.length; at++)
    for (const value of [0, 255]) {
      const damaged = head.slice()
      damaged[at] = value
      imageSize(type, damaged)
    }
})
test("other types, and pictures without an area, have no size", () => {
  expect(imageSize("image/svg+xml", text("<svg width='3' height='2'>"))).toBeNull()
  expect(imageSize("image/png", png(0, 200))).toBeNull()
})

test("only safe types open in the browser", () => {
  for (const type of ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "application/pdf", "video/mp4", "video/webm", "audio/mpeg", "audio/wav", "text/plain"])
    expect([type, opensInBrowser(type)]).toEqual([type, true])
  for (const type of ["image/svg+xml", "text/html", "text/xml", "application/json", "image/heic", "application/octet-stream"])
    expect([type, opensInBrowser(type)]).toEqual([type, false])
})

test("a website's host can send a file as it is only by an extension that can't run script", () => {
  for (const name of ["files/f1/bike.png", "menu.PDF", "report.docx", "film.mp4", "notes.txt"]) expect([name, isSafeToHost(name)]).toEqual([name, true])
  for (const name of ["logo.svg", "page.html", "page.htm", "feed.xml", "page.xhtml", "photo.png.html", "README", "files/f1.png/run"])
    expect([name, isSafeToHost(name)]).toEqual([name, false])
})

test.each([
  ["image/svg+xml", "image"],
  ["video/quicktime", "video"],
  ["application/pdf", "document"],
  ["text/csv", "document"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document"],
  ["application/vnd.oasis.opendocument.text", "document"],
  ["audio/mpeg", "other"],
  ["application/zip", "other"],
])("%s is a kind of %s", (type, kind) => expect(kindOf(type)).toBe(kind))
