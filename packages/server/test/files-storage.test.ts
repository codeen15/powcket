import { existsSync } from "node:fs"
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest"
import { diskStorage } from "../src/files/disk.ts"
import { objectUrl, s3Storage } from "../src/files/s3.ts"
import { openStorage, type Storage } from "../src/files/storage.ts"
import { startFakeS3, type FakeS3 } from "./fake-s3.ts"

let root: string
let fake: FakeS3
beforeAll(async () => void (fake = await startFakeS3()))
afterAll(() => fake.close())
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "powcket-files-"))
  fake.objects.clear()
  fake.requests.length = 0
})
afterEach(() => rm(root, { recursive: true, force: true }))

const streamOf = (...parts: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(new TextEncoder().encode(part))
      controller.close()
    },
  })
const read = async (storage: Storage, key: string, range?: { start: number; end: number }) => {
  const stream = await storage.get(key, range)
  return stream && (await new Response(stream).text())
}
const filesIn = async (dir: string) =>
  existsSync(dir) ? (await readdir(dir, { recursive: true, withFileTypes: true })).filter((item) => item.isFile()).map((item) => item.name) : []

const KEY = "files/7b0c/photo.jpg"
const real = process.env.TEST_S3_URL
const kinds: [string, () => Storage, (() => Promise<string[]>) | null][] = [
  ["disk", () => diskStorage(root), () => filesIn(root)],
  ["fake S3", () => s3Storage(fake.options), async () => [...fake.objects.keys()]],
  ["fake S3 with a prefix", () => s3Storage({ ...fake.options, prefix: "site a/b" }), async () => [...fake.objects.keys()]],
]
if (real) kinds.push(["real S3", () => openStorage(`${real}/${crypto.randomUUID()}`, ":memory:"), null])

describe.each(kinds)("%s", (_name, open, stored) => {
  test("gives back what was put, whole and in part", async () => {
    const storage = open()
    await storage.put(KEY, streamOf("abc", "def"), 6, "image/jpeg")
    expect(await read(storage, KEY)).toBe("abcdef")
    expect(await read(storage, KEY, { start: 2, end: 4 })).toBe("cde")
    expect(await read(storage, KEY, { start: 0, end: 0 })).toBe("a")
    await storage.delete(KEY)
    expect(await read(storage, KEY)).toBeNull()
  })

  test("gives null for a missing file, and deleting one is no error", async () => {
    const storage = open()
    expect(await storage.get("files/none/a.txt")).toBeNull()
    await storage.delete("files/none/a.txt")
  })

  test("a body that fails halfway rejects and leaves nothing behind", async () => {
    const storage = open()
    let pulls = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(new Uint8Array(3))
        else controller.error(new Error("the visitor left"))
      },
    })
    await expect(storage.put(KEY, body, 6, "image/jpeg")).rejects.toThrow("the visitor left")
    expect(await storage.get(KEY)).toBeNull()
    if (stored) expect(await stored()).toEqual([])
  })

  test.each([5, 7])("a body of 6 bytes that should have %i rejects and leaves nothing behind", async (size) => {
    const storage = open()
    await expect(storage.put(KEY, streamOf("abc", "def"), size, "image/jpeg")).rejects.toThrow(/size/)
    expect(await storage.get(KEY)).toBeNull()
    if (stored) expect(await stored()).toEqual([])
  })

  test("check passes when files can be stored, and leaves nothing behind", async () => {
    await open().check()
    if (stored) expect(await stored()).toEqual([])
  })
})

describe("disk", () => {
  test("check names a path that can't hold files", async () => {
    const path = join(root, "taken")
    await writeFile(path, "a file")
    await expect(diskStorage(path).check()).rejects.toThrow(path)
  })
  test("a key can't leave the folder", async () => {
    const storage = diskStorage(join(root, "inside"))
    await writeFile(join(root, "secret.txt"), "secret")
    await expect(storage.get("../secret.txt")).rejects.toThrow()
    await expect(storage.put("../out.txt", streamOf("a"), 1, "text/plain")).rejects.toThrow()
    expect(await filesIn(root)).toEqual(["secret.txt"])
  })
  test("a temporary folder is removed on close", async () => {
    const storage = openStorage(undefined, ":memory:")
    await storage.put(KEY, streamOf("abc"), 3, "image/jpeg")
    expect(existsSync(storage.label)).toBe(true)
    await storage.close()
    expect(existsSync(storage.label)).toBe(false)
  })
})

describe("S3", () => {
  test("sends the size, so no bucket has to accept chunked uploads", async () => {
    await s3Storage(fake.options).put(KEY, streamOf("abc", "def"), 6, "image/jpeg")
    const { headers } = fake.requests[0]!
    expect(headers["content-length"]).toBe("6")
    expect(headers["transfer-encoding"]).toBeUndefined()
    expect(fake.objects.get(KEY)!.type).toBe("image/jpeg")
  })
  test("a prefix is part of every key", async () => {
    await s3Storage({ ...fake.options, prefix: "site-a" }).put(KEY, streamOf("abc"), 3, "image/jpeg")
    expect([...fake.objects.keys()]).toEqual([`site-a/${KEY}`])
  })
  test("check says what S3 answered, without any key", async () => {
    const wrongKey = s3Storage({ ...fake.options, secretAccessKey: "wrong-secret" })
    const error: Error = await wrongKey.check().then(() => expect.unreachable(), (error) => error)
    expect(error.message).toContain("SignatureDoesNotMatch")
    expect(error.message).not.toMatch(/wrong-secret|AKIATEST/)
    await expect(s3Storage({ ...fake.options, bucket: "nope" }).check()).rejects.toThrow("NoSuchBucket")
    await expect(s3Storage({ ...fake.options, bucket: "nope" }).get(KEY)).rejects.toThrow("NoSuchBucket")
    await expect(s3Storage({ ...fake.options, endpoint: "http://127.0.0.1:1" }).check()).rejects.toThrow("127.0.0.1:1")
  })
  test("a visitor who stops reading for a while still gets the whole file", async () => {
    const bytes = Buffer.alloc(20 * 1024 * 1024, 7)
    fake.objects.set(KEY, { bytes, type: undefined })
    const reader = (await s3Storage(fake.options, 200).get(KEY))!.getReader()
    let got = (await reader.read()).value!.byteLength
    await new Promise((resolve) => setTimeout(resolve, 900))
    for (let part = await reader.read(); !part.done; part = await reader.read()) got += part.value.byteLength
    expect(got).toBe(bytes.length)
  })
  test("a bucket that stops sending is given up", async () => {
    const stuck = createServer((_request, response) => void response.writeHead(200, { "content-length": 10 }).write("abc"))
    await new Promise<void>((resolve) => stuck.listen(0, "127.0.0.1", resolve))
    const endpoint = `http://127.0.0.1:${(stuck.address() as AddressInfo).port}`
    const stream = await s3Storage({ ...fake.options, endpoint }, 200).get(KEY)
    await expect(new Response(stream).text()).rejects.toThrow()
    stuck.closeAllConnections()
    stuck.close()
  })
  test("AWS has the bucket in the host, other providers in the path", () => {
    const aws = { bucket: "mine", prefix: "a", region: "eu-west-1", accessKeyId: "", secretAccessKey: "" }
    expect(objectUrl(aws, KEY).href).toBe(`https://mine.s3.eu-west-1.amazonaws.com/a/${KEY}`)
    expect(objectUrl({ ...aws, endpoint: "https://x.r2.example.com/" }, KEY).href).toBe(`https://x.r2.example.com/mine/a/${KEY}`)
    // A dot in the name doesn't fit AWS's certificate.
    expect(objectUrl({ ...aws, bucket: "files.mine.com" }, KEY).href).toBe(`https://s3.eu-west-1.amazonaws.com/files.mine.com/a/${KEY}`)
  })
})

describe("openStorage", () => {
  const env = { AWS_REGION: "eu-west-1", AWS_ACCESS_KEY_ID: "id", AWS_SECRET_ACCESS_KEY: "secret" }
  test("without an option, files are kept next to the database", () => {
    expect(openStorage(undefined, "./data/site.db", {}).label).toBe(resolve("data/files"))
    expect(openStorage(undefined, "postgres://localhost/x", {}).label).toBe(resolve("powcket-data/files"))
    expect(openStorage("/srv/media", "./data/site.db", {}).label).toBe(resolve("/srv/media/files"))
  })
  test("s3:// uses the bucket, the prefix and the environment", () => {
    expect(openStorage("s3://my-files", "x.db", env).label).toBe('S3, bucket "my-files"')
    expect(openStorage("s3://my-files/a/b/", "x.db", env).label).toBe('S3, bucket "my-files", folder "a/b"')
    const { AWS_REGION: _region, ...withoutRegion } = env
    openStorage("s3://my-files", "x.db", { ...withoutRegion, AWS_ENDPOINT_URL_S3: "https://r2.example.com" })
  })
  test.each(["AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"])("s3:// without %s says so", (name) => {
    expect(() => openStorage("s3://my-files", "x.db", { ...env, [name]: "" })).toThrow(name)
  })
  test("other addresses are refused", () => {
    expect(() => openStorage("gs://my-files", "x.db", env)).toThrow("gs://")
    expect(() => openStorage("s3://", "x.db", env)).toThrow("s3://bucket")
    expect(() => openStorage("s3://my-files", "x.db", { ...env, AWS_ENDPOINT_URL_S3: "r2.example.com" })).toThrow("AWS_ENDPOINT_URL_S3")
  })
})
