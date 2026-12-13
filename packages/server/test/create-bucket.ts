import { signRequest } from "../src/files/sign.ts"

// Creates the bucket CI tests against: node packages/server/test/create-bucket.ts <name>
const { AWS_ENDPOINT_URL_S3, AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY } = process.env
const url = new URL(`${AWS_ENDPOINT_URL_S3}/${process.argv[2]}`)
const headers = signRequest({
  method: "PUT",
  url,
  headers: {},
  payloadHash: "UNSIGNED-PAYLOAD",
  credentials: { accessKeyId: AWS_ACCESS_KEY_ID!, secretAccessKey: AWS_SECRET_ACCESS_KEY! },
  region: AWS_REGION!,
  service: "s3",
  now: new Date(),
})
const answer = await fetch(url, { method: "PUT", headers })
if (!answer.ok) throw new Error(`Creating the bucket failed with ${answer.status}: ${await answer.text()}`)
