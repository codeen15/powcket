import { createHash, createHmac } from "node:crypto"

export type Credentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string | undefined }

/**
 * Signs a request with AWS Signature Version 4, and returns the headers to send. Every header passed in is signed.
 * `payloadHash` is the SHA-256 of the body, or "UNSIGNED-PAYLOAD" for one that is streamed.
 */
export function signRequest(input: {
  method: string
  url: URL
  headers: Record<string, string>
  payloadHash: string
  credentials: Credentials
  region: string
  service: string
  now: Date
}): Record<string, string> {
  const { method, url, payloadHash, credentials, region, service } = input
  const time = input.now.toISOString().replace(/[-:]|\.\d+/g, "")
  const day = time.slice(0, 8)

  const headers: Record<string, string> = { host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": time }
  if (credentials.sessionToken) headers["x-amz-security-token"] = credentials.sessionToken
  for (const [name, value] of Object.entries(input.headers)) headers[name.toLowerCase()] = value.trim()

  const names = Object.keys(headers).sort()
  const signedHeaders = names.join(";")
  const query = [...url.searchParams].map(([key, value]) => `${encode(key)}=${encode(value)}`).sort().join("&")
  const canonical = [
    method,
    url.pathname.split("/").map((part) => encode(decodeURIComponent(part))).join("/"),
    query,
    ...names.map((name) => `${name}:${headers[name]}`),
    "",
    signedHeaders,
    payloadHash,
  ].join("\n")

  const scope = `${day}/${region}/${service}/aws4_request`
  const text = ["AWS4-HMAC-SHA256", time, scope, createHash("sha256").update(canonical).digest("hex")].join("\n")
  const key = [day, region, service, "aws4_request"].reduce<string | Buffer>(hmac, `AWS4${credentials.secretAccessKey}`)
  const signature = hmac(key, text).toString("hex")
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope},SignedHeaders=${signedHeaders},Signature=${signature}`
  return headers
}

const hmac = (key: string | Buffer, text: string): Buffer => createHmac("sha256", key).update(text).digest()

/** `encodeURIComponent` leaves a few characters alone that have to be encoded here. */
const encode = (text: string) =>
  encodeURIComponent(text).replace(/[!'()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`)
