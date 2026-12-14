import { request as httpRequest, type IncomingMessage } from "node:http"
import { request as httpsRequest } from "node:https"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as NodeStream } from "node:stream/web"
import { signRequest, type Credentials } from "./sign.ts"
import { exactly, tryOut, type Storage } from "./storage.ts"

export type S3Options = Credentials & {
  bucket: string
  /** A folder inside the bucket, or "". */
  prefix: string
  region: string
  /** The address of another provider than AWS. */
  endpoint?: string | undefined
}

// How long nothing may happen before a request is given up.
const IDLE_MS = 30_000

type Body = { stream: ReadableStream<Uint8Array>; size: number; type: string }

/** Keeps files in S3 or something that works like it. Files are streamed, and never held as a whole. */
export function s3Storage(options: S3Options, idleMs = IDLE_MS): Storage {
  const { bucket, prefix, region } = options

  // `fetch` can't promise to send a stream's size, and S3 needs it.
  function send(method: string, key: string, headers: Record<string, string> = {}, body?: Body): Promise<IncomingMessage> {
    const url = objectUrl(options, key)
    if (body) headers = { ...headers, "content-length": String(body.size), "content-type": body.type }
    const signed = signRequest({ method, url, headers, payloadHash: "UNSIGNED-PAYLOAD", credentials: options, region, service: "s3", now: new Date() })
    return new Promise((resolve, reject) => {
      let answer: IncomingMessage | undefined
      const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, { method, headers: signed }, (incoming) => resolve((answer = incoming)))
      let cause: Error | undefined
      request.on("error", (error) => reject(cause ?? new Error(`Couldn't reach ${url.host}: ${error.message || (error as NodeJS.ErrnoException).code}`)))
      request.setTimeout(idleMs)
      request.on("timeout", () => {
        // What S3 sent is still waiting to be read, so the visitor is slow, not S3. Look again later.
        if (answer && answer.readableLength > 0) return void request.socket?.setTimeout(idleMs)
        const tooLong = new Error("it took too long to answer")
        answer?.destroy(tooLong)
        request.destroy(tooLong)
      })
      if (!body) return void request.end()
      const source = Readable.fromWeb(body.stream as NodeStream)
      const counted = exactly(body.size)
      // A problem with the file itself says more than the broken connection that follows from it.
      for (const part of [source, counted]) part.on("error", (error) => (cause ??= error))
      pipeline(source, counted, request).catch((error) => request.destroy(error))
    })
  }

  const isGood = (answer: IncomingMessage) => answer.statusCode! >= 200 && answer.statusCode! < 300
  async function failure(answer: IncomingMessage): Promise<{ code: string; error: Error }> {
    const text = (await new Response(Readable.toWeb(answer) as ReadableStream).text()).slice(0, 10_000)
    const inside = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(text)?.[1]
    const code = inside("Code") ?? String(answer.statusCode)
    return { code, error: new Error(`S3 answered ${code}${inside("Message") ? `: ${inside("Message")}` : ""}`) }
  }

  const storage: Storage = {
    label: `S3, bucket "${bucket}"${prefix ? `, folder "${prefix}"` : ""}`,

    async put(key, stream, size, type) {
      try {
        const answer = await send("PUT", key, {}, { stream, size, type })
        if (!isGood(answer)) throw (await failure(answer)).error
        answer.resume()
      } catch (error) {
        // Too long a body may have been stored before that showed.
        await storage.delete(key).catch(() => {})
        throw error
      }
    },

    async get(key, range) {
      const answer = await send("GET", key, range ? { range: `bytes=${range.start}-${range.end}` } : {})
      if (isGood(answer)) return Readable.toWeb(answer) as ReadableStream<Uint8Array>
      const { code, error } = await failure(answer)
      if (code === "NoSuchKey" || code === "404") return null
      throw error
    },

    async delete(key) {
      const answer = await send("DELETE", key)
      if (isGood(answer)) return void answer.resume()
      const { code, error } = await failure(answer)
      if (code !== "NoSuchKey") throw error
    },

    check: () => tryOut(storage),
    async close() {},
  }
  return storage
}

/** The address of a stored file. */
export function objectUrl({ bucket, prefix, region, endpoint }: S3Options, key: string): URL {
  const path = [...(prefix ? prefix.split("/") : []), ...key.split("/")].map(encodeURIComponent).join("/")
  if (endpoint !== undefined) return new URL(`${endpoint.replace(/\/+$/, "")}/${bucket}/${path}`)
  // AWS's certificate doesn't fit a bucket name with a dot in front of it.
  if (bucket.includes(".")) return new URL(`https://s3.${region}.amazonaws.com/${bucket}/${path}`)
  return new URL(`https://${bucket}.s3.${region}.amazonaws.com/${path}`)
}
