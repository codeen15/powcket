/** The smallest bytes that say what a file is and how large its picture is. They can't be shown as pictures. */

const ascii = (value: string) => [...value].map((letter) => letter.charCodeAt(0))
const be16 = (n: number) => [n >> 8, n & 255]
const be32 = (n: number) => [0, 0, ...be16(n)]
const le16 = (n: number) => [n & 255, n >> 8]
const le24 = (n: number) => [...le16(n), 0]
const le32 = (n: number) => [...le24(n), 0]
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat())

export const text = (value: string) => new TextEncoder().encode(value)

export const png = (width: number, height: number) =>
  bytes([0x89, ...ascii("PNG\r\n\x1a\n")], be32(13), ascii("IHDR"), be32(width), be32(height), [8, 6, 0, 0, 0], be32(0))

export const gif = (width: number, height: number) => bytes(ascii("GIF89a"), le16(width), le16(height), [0, 0, 0])

/** `orientation` is how the camera was held, from 1 to 8. */
export function jpeg(width: number, height: number, orientation?: number, order: "II" | "MM" = "II") {
  const u16 = order === "II" ? le16 : be16
  const u32 = order === "II" ? le32 : be32
  const tiff = [...ascii(order), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation ?? 1), 0, 0, ...u32(0)]
  const exif = [...ascii("Exif\0\0"), ...tiff]
  return bytes(
    [0xff, 0xd8, 0xff, 0xe0, ...be16(4), 0, 0],
    orientation === undefined ? [] : [0xff, 0xe1, ...be16(exif.length + 2), ...exif],
    [0xff, 0xc4, ...be16(3), 0], // a table, whose marker looks like a size
    [0xff, 0xc2, ...be16(11), 8, ...be16(height), ...be16(width), 1, 1, 0x11, 0],
    [0xff, 0xd9],
  )
}

const riff = (chunk: string, data: number[]) =>
  bytes(ascii("RIFF"), le32(data.length + 12), ascii("WEBP"), ascii(chunk), le32(data.length), data)
export const webp = {
  VP8: (width: number, height: number) => riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height)]),
  VP8L: (width: number, height: number) => riff("VP8L", [0x2f, ...le32x((width - 1) | ((height - 1) << 14))]),
  VP8X: (width: number, height: number) => riff("VP8X", [0, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)]),
}
const le32x = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]

const box = (type: string, ...parts: number[][]) => {
  const data = parts.flat()
  return [...be32(data.length + 8), ...ascii(type), ...data]
}
const ispe = (width: number, height: number) => box("ispe", be32(0), be32(width), be32(height))
/** With a smaller picture inside it, as real files have. `turns` is how many quarter turns to show it with. */
export const avif = (width: number, height: number, turns = 0) =>
  bytes(
    box("ftyp", ascii("avif"), be32(0), ascii("mif1")),
    box("meta", be32(0), box("iprp", box("ipco", ispe(16, 16), ispe(width, height), turns ? box("irot", [turns]) : []))),
  )
export const heic = () => bytes(box("ftyp", ascii("heic"), be32(0), ascii("mif1")), [0, 0, 0, 0])
export const tiff = () => bytes(ascii("II"), le16(42), le32(8))
export const pdf = () => text("%PDF-1.7\n")
