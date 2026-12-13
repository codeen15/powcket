import { createServer, type IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import { signRequest } from "../src/files/sign.ts"
import type { S3Options } from "../src/files/s3.ts"

export type FakeS3 = {
  options: S3Options
  objects: Map<string, { bytes: Buffer; type: string | undefined }>
  requests: { method: string; path: string; headers: IncomingMessage["headers"] }[]
  close(): Promise<void>
}

/** The few parts of S3 that powcket uses, with one bucket named "test". It refuses requests signed wrongly. */
export async function startFakeS3(): Promise<FakeS3> {
  const credentials = { accessKeyId: "AKIATEST", secretAccessKey: "very-secret-key" }
  const objects: FakeS3["objects"] = new Map()
  const requests: FakeS3["requests"] = []

  const server = createServer(async (request, response) => {
    const method = request.method!
    const url = new URL(request.url!, `http://${request.headers.host}`)
    requests.push({ method, path: url.pathname, headers: request.headers })
    const fail = (status: number, code: string, message: string) => {
      response.writeHead(status, { "content-type": "application/xml" })
      response.end(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>${message}</Message><AWSAccessKeyId>AKIATEST</AWSAccessKeyId></Error>`)
    }

    const signed = /SignedHeaders=([^,]+)/.exec(request.headers.authorization ?? "")?.[1]?.split(";") ?? []
    const date = String(request.headers["x-amz-date"])
    const expected = signRequest({
      method,
      url,
      headers: Object.fromEntries(
        signed.filter((name) => !/^(host|x-amz-date|x-amz-content-sha256)$/.test(name)).map((name) => [name, String(request.headers[name])]),
      ),
      payloadHash: String(request.headers["x-amz-content-sha256"]),
      credentials,
      region: "auto",
      service: "s3",
      now: new Date(date.replace(/^(....)(..)(..T..)(..)(..Z)$/, "$1-$2-$3:$4:$5")),
    })
    const chunks: Buffer[] = []
    try {
      for await (const chunk of request) chunks.push(chunk)
    } catch {
      return // the sender gave up, so nothing is stored
    }
    if (expected.authorization !== request.headers.authorization)
      return fail(403, "SignatureDoesNotMatch", "The request signature we calculated does not match the signature you provided.")
    if (!url.pathname.startsWith("/test/")) return fail(404, "NoSuchBucket", "The specified bucket does not exist")

    const key = decodeURIComponent(url.pathname.slice("/test/".length))
    if (method === "PUT") {
      objects.set(key, { bytes: Buffer.concat(chunks), type: request.headers["content-type"] })
      return response.writeHead(200).end()
    }
    if (method === "DELETE") {
      objects.delete(key)
      return response.writeHead(204).end()
    }
    const object = objects.get(key)
    if (!object) return fail(404, "NoSuchKey", "The specified key does not exist.")
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "")
    if (range) return response.writeHead(206).end(object.bytes.subarray(Number(range[1]), Number(range[2]) + 1))
    response.writeHead(200).end(object.bytes)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    options: { bucket: "test", prefix: "", region: "auto", endpoint, ...credentials },
    objects,
    requests,
    async close() {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
