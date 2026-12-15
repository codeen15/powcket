/** How files are grouped in the media library. */
export const KINDS = ["image", "video", "document", "other"] as const
export type Kind = (typeof KINDS)[number]

/** The most of a file that is read to find out what it is. Photos can have long notes before their size. */
export const HEAD_BYTES = 256 * 1024

const MAX_NAME = 100
const UNKNOWN = "application/octet-stream"

// Only for types whose bytes say too little. The others are recognised by their bytes alone.
const BY_EXTENSION = new Map(
  Object.entries({
    svg: "image/svg+xml",
    html: "text/html",
    htm: "text/html",
    txt: "text/plain",
    csv: "text/csv",
    md: "text/markdown",
    json: "application/json",
    xml: "text/xml",
    zip: "application/zip",
    gz: "application/gzip",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    odt: "application/vnd.oasis.opendocument.text",
    ods: "application/vnd.oasis.opendocument.spreadsheet",
    odp: "application/vnd.oasis.opendocument.presentation",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    m4a: "audio/mp4",
  }),
)

// Nothing in here can run a script on the address it is opened from.
const OPENS = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/wav",
  "text/plain",
])

/** The name a file gets in its address: a-z, 0-9, "-" and ".", with the extension kept. */
export function cleanName(original: string): string {
  const plain = original.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  const dot = plain.lastIndexOf(".")
  const extension = dot >= 0 ? (/^\.[a-z0-9]{1,10}$/.exec(plain.slice(dot))?.[0] ?? "") : ""
  const clean = (text: string) =>
    text
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/-*\.[-.]*/g, ".")
      .replace(/^[-.]+|[-.]+$/g, "")
  // A name that is only an extension, such as ".env", is a name.
  if (dot === 0) return safe(clean(plain).slice(0, MAX_NAME))
  const stem = clean(extension ? plain.slice(0, dot) : plain).slice(0, MAX_NAME - extension.length)
  return safe(stem.replace(/[-.]+$/, "")).slice(0, MAX_NAME - extension.length) + extension
}

/** Windows opens a device for some names, whatever their extension. */
function safe(stem: string): string {
  if (stem === "") return "file"
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/.test(stem) ? `file-${stem}` : stem
}

/** The type of a file. What the browser claims isn't asked, because anyone can send anything. */
export function detectType(name: string, head: Uint8Array): string {
  const found = typeFromBytes(head)
  if (found) return found
  return BY_EXTENSION.get(/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "") ?? UNKNOWN
}

function typeFromBytes(head: Uint8Array): string | undefined {
  const at = (start: number, text: string) => latin(head, start, text.length) === text
  if (at(0, "\x89PNG\r\n\x1a\n")) return "image/png"
  if (at(0, "\xff\xd8\xff")) return "image/jpeg"
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "image/gif"
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp"
  if (at(0, "II*\0") || at(0, "MM\0*")) return "image/tiff"
  if (at(0, "%PDF-")) return "application/pdf"
  if (at(4, "ftyp")) {
    const brands = latin(head, 8, Math.min(viewOf(head).getUint32(0), 256) - 8)
    if (/avi[fs]/.test(brands)) return "image/avif"
    if (/hei[cxms]|hev[cx]/.test(brands)) return "image/heic"
  }
  return undefined
}

export function kindOf(type: string): Kind {
  if (type.startsWith("image/")) return "image"
  if (type.startsWith("video/")) return "video"
  const isDocument =
    type === "application/pdf" ||
    type.startsWith("text/") ||
    /^application\/(msword|vnd\.(ms-|openxmlformats-officedocument|oasis\.opendocument))/.test(type)
  return isDocument ? "document" : "other"
}

/** Whether a browser may show the file. Everything else is only ever downloaded. */
export const opensInBrowser = (type: string): boolean => OPENS.has(type)

// A website's host sends a file with the type its extension says, whatever powcket found in its bytes, so a
// copied page.html or logo.svg would run its script on the website's own address. None of these can.
const HOSTED = new Set(
  "png jpg jpeg gif webp avif tif tiff heic pdf mp4 webm mov mp3 wav ogg m4a txt csv md json zip gz doc docx xls xlsx ppt pptx odt ods odp".split(" "),
)

/** Whether a file with this name can be put on a website as it is: its extension is one that can't run script. */
export const isSafeToHost = (name: string): boolean => HOSTED.has(/\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? "")

type Size = { width: number; height: number }

const READERS: Record<string, (view: DataView, head: Uint8Array) => Size | null> = {
  "image/png": (view) => ({ width: view.getUint32(16), height: view.getUint32(20) }),
  "image/gif": (view) => ({ width: view.getUint16(6, true), height: view.getUint16(8, true) }),
  "image/jpeg": jpegSize,
  "image/webp": webpSize,
  "image/avif": avifSize,
}

/** The size a picture is shown at, or null if its first bytes don't say. */
export function imageSize(type: string, head: Uint8Array): Size | null {
  try {
    const size = READERS[type]?.(viewOf(head), head)
    return size && size.width > 0 && size.height > 0 ? size : null
  } catch (error) {
    if (error instanceof RangeError) return null // cut off or damaged
    throw error
  }
}

function jpegSize(view: DataView, head: Uint8Array): Size | null {
  let turned = false
  for (let at = 2; view.getUint8(at) === 0xff; ) {
    const marker = view.getUint8(at + 1)
    if (marker === 0xff) {
      at++ // padding
      continue
    }
    if (marker === 0xda || marker === 0xd9) return null // the picture starts, without a size
    const isSize = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isSize) {
      const [height, width] = [view.getUint16(at + 5), view.getUint16(at + 7)]
      return turned ? { width: height, height: width } : { width, height }
    }
    const length = view.getUint16(at + 2)
    if (marker === 0xe1 && latin(head, at + 4, 6) === "Exif\0\0") turned = isTurned(view, at + 10)
    at += 2 + length
  }
  return null
}

/** Whether the camera was held on its side, from the notes that start at `start`. Damaged notes count as no. */
function isTurned(view: DataView, start: number): boolean {
  try {
    const little = view.getUint16(start) === 0x4949
    const directory = start + view.getUint32(start + 4, little)
    const count = view.getUint16(directory, little)
    for (let n = 0; n < count; n++) {
      const entry = directory + 2 + n * 12
      if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little) >= 5 && view.getUint16(entry + 8, little) <= 8
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  return false
}

function webpSize(view: DataView, head: Uint8Array): Size | null {
  const uint24 = (at: number) => view.getUint16(at, true) | (view.getUint8(at + 2) << 16)
  switch (latin(head, 12, 4)) {
    case "VP8 ":
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
    case "VP8L": {
      const bits = view.getUint32(21, true)
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
    case "VP8X":
      return { width: uint24(24) + 1, height: uint24(27) + 1 }
    default:
      return null
  }
}

/** The largest picture in the file, because it can also hold the tiles and a preview of it. */
function avifSize(view: DataView, head: Uint8Array): Size | null {
  let largest: Size | null = null
  let turned = false
  const walk = (start: number, end: number) => {
    for (let at = start; at + 8 <= end; ) {
      const length = view.getUint32(at)
      const type = latin(head, at + 4, 4)
      if (length < 8) return // runs to the end of the file, or is damaged
      if (type === "meta") walk(at + 12, Math.min(at + length, end))
      else if (type === "iprp" || type === "ipco") walk(at + 8, Math.min(at + length, end))
      else if (type === "irot") turned = view.getUint8(at + 8) % 2 === 1
      else if (type === "ispe") {
        const size = { width: view.getUint32(at + 12), height: view.getUint32(at + 16) }
        if (!largest || size.width * size.height > largest.width * largest.height) largest = size
      }
      at += length
    }
  }
  walk(0, head.length)
  const size = largest as Size | null
  return size && turned ? { width: size.height, height: size.width } : size
}

const viewOf = (head: Uint8Array) => new DataView(head.buffer, head.byteOffset, head.byteLength)
const latin = (head: Uint8Array, start: number, length: number) => String.fromCharCode(...head.subarray(start, Math.max(start, start + length)))
