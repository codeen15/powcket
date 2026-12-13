import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Transform } from "node:stream"
import { isPostgres } from "../db/open.ts"
import { diskStorage } from "./disk.ts"
import { s3Storage } from "./s3.ts"

/** A part of a file. Both ends are included. */
export type Range = { start: number; end: number }

/** Where the bytes of files are kept. A key looks like "files/<id>/<name>". */
export interface Storage {
  /** For people: a folder, or `S3, bucket "my-files"`. Never holds a secret. */
  readonly label: string
  /** Stores exactly `size` bytes. If it fails, nothing is left at `key`. */
  put(key: string, body: ReadableStream<Uint8Array>, size: number, type: string): Promise<void>
  /** Returns null if there is no such file. */
  get(key: string, range?: Range): Promise<ReadableStream<Uint8Array> | null>
  /** No error if the file is already gone. */
  delete(key: string): Promise<void>
  /** Throws an error that says what is wrong if files can't be stored. */
  check(): Promise<void>
  close(): Promise<void>
}

/**
 * Opens the storage that `files` names: a folder, or s3://bucket/prefix with its keys in the environment.
 * Without it, files are kept next to the SQLite database.
 */
export function openStorage(files: string | undefined, databaseUrl: string, env: NodeJS.ProcessEnv = process.env): Storage {
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(files ?? "")?.[1]?.toLowerCase()
  if (files && scheme === "s3") return openS3(files, env)
  if (scheme) throw new Error(`Files can't be kept at "${scheme}://". Use a folder, or s3://bucket.`)
  if (files) return diskStorage(files)
  if (databaseUrl === ":memory:") return diskStorage(mkdtempSync(join(tmpdir(), "powcket-files-")), { temporary: true })
  return diskStorage(isPostgres(databaseUrl) ? "./powcket-data" : dirname(databaseUrl))
}

function openS3(files: string, env: NodeJS.ProcessEnv): Storage {
  const [bucket = "", ...rest] = files.slice("s3://".length).split("/")
  if (bucket === "") throw new Error("The address of a bucket looks like s3://bucket or s3://bucket/folder.")
  const endpoint = env.AWS_ENDPOINT_URL_S3 || undefined
  if (endpoint !== undefined && !(URL.canParse(endpoint) && /^https?:$/.test(new URL(endpoint).protocol)))
    throw new Error("AWS_ENDPOINT_URL_S3 must look like https://s3.example.com.")
  const needed = (name: string) => {
    const value = env[name]
    if (!value) throw new Error(`Keeping files in S3 needs ${name} in the environment.`)
    return value
  }
  return s3Storage({
    bucket,
    prefix: rest.filter((part) => part !== "").join("/"),
    // Other providers have their region in the address, and take "auto".
    region: endpoint === undefined ? needed("AWS_REGION") : env.AWS_REGION || "auto",
    endpoint,
    accessKeyId: needed("AWS_ACCESS_KEY_ID"),
    secretAccessKey: needed("AWS_SECRET_ACCESS_KEY"),
    sessionToken: env.AWS_SESSION_TOKEN || undefined,
  })
}

/** Passes bytes on, and fails if there are more or fewer than `size`. */
export function exactly(size: number): Transform {
  let seen = 0
  const wrong = () => new Error(`The file doesn't have the size it was sent with, which was ${size} bytes`)
  return new Transform({
    transform(chunk: Uint8Array, _encoding, done) {
      seen += chunk.byteLength
      if (seen > size) done(wrong())
      else done(null, chunk)
    },
    flush: (done) => done(seen === size ? null : wrong()),
  })
}

/** Stores, reads and removes a small file. */
export async function tryOut(storage: Pick<Storage, "put" | "get" | "delete">): Promise<void> {
  const key = `files/check-${crypto.randomUUID()}/check.txt`
  await storage.put(key, new Blob(["ok"]).stream(), 2, "text/plain")
  const stream = await storage.get(key)
  const text = stream && (await new Response(stream).text())
  await storage.delete(key)
  if (text !== "ok") throw new Error("A stored file couldn't be read back.")
}

const CHECK_MS = 5000

/** Why files can't be stored, or null. Content works without them, so this never stops a start, or holds it up for long. */
export async function storageProblem(storage: Storage): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<string>((resolve) => {
    timer = setTimeout(resolve, CHECK_MS, `${storage.label} didn't answer within ${CHECK_MS / 1000} seconds`)
  })
  const checked = storage.check().then(
    () => null,
    (error: Error) => error.message,
  )
  return Promise.race([checked, late]).finally(() => clearTimeout(timer))
}
