import { createHash } from "node:crypto"
import { expect, test } from "vitest"
import { signRequest } from "../src/files/sign.ts"

// The examples AWS publishes for Signature Version 4 in an Authorization header, with their signatures.
const credentials = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" }
const hash = (text: string) => createHash("sha256").update(text).digest("hex")
const sign = (method: string, path: string, headers: Record<string, string> = {}, payload = "") =>
  signRequest({
    method,
    url: new URL(`https://examplebucket.s3.amazonaws.com${path}`),
    headers,
    payloadHash: hash(payload),
    credentials,
    region: "us-east-1",
    service: "s3",
    now: new Date("2013-05-24T00:00:00Z"),
  })

test.each([
  ["GET", "/test.txt", { Range: "bytes=0-9" }, "", "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"],
  [
    "PUT",
    "/test$file.text",
    { Date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" },
    "Welcome to Amazon S3.",
    "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
  ],
  ["GET", "/?lifecycle", {}, "", "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543"],
  ["GET", "/?max-keys=2&prefix=J", {}, "", "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"],
] as [string, string, Record<string, string>, string, string][])("signs %s %s like AWS", (method, path, headers, payload, signature) => {
  expect(sign(method, path, headers, payload).authorization).toContain(`Signature=${signature}`)
})

test("a session token is sent and signed", () => {
  const headers = signRequest({
    method: "GET",
    url: new URL("https://example.com/a"),
    headers: {},
    payloadHash: "UNSIGNED-PAYLOAD",
    credentials: { ...credentials, sessionToken: "temporary" },
    region: "auto",
    service: "s3",
    now: new Date("2013-05-24T00:00:00Z"),
  })
  expect(headers["x-amz-security-token"]).toBe("temporary")
  expect(headers.authorization).toContain("SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-security-token,")
})
