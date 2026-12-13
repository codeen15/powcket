import { createWriteStream } from "node:fs"
import { mkdir, open, rename, rm, rmdir } from "node:fs/promises"
import { dirname, resolve, sep } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as NodeStream } from "node:stream/web"
import { exactly, tryOut, type Storage } from "./storage.ts"

/** Keeps files in the folder `files` inside `root`. A temporary `root` is removed on close. */
export function diskStorage(root: string, { temporary = false } = {}): Storage {
  const base = resolve(root)
  const pathOf = (key: string) => {
    const path = resolve(base, key)
    if (!path.startsWith(base + sep)) throw new Error(`"${key}" isn't inside the folder for files`)
    return path
  }
  // Each file has a folder of its own, which goes when it's empty.
  const tidy = (path: string) => rmdir(dirname(path)).catch(() => {})

  const storage: Storage = {
    label: resolve(base, "files"),

    async put(key, body, size) {
      const path = pathOf(key)
      await mkdir(dirname(path), { recursive: true })
      // Written under another name first, so a file is never found half written.
      const partial = `${path}.${crypto.randomUUID()}.partial`
      try {
        await pipeline(Readable.fromWeb(body as NodeStream), exactly(size), createWriteStream(partial, { flags: "wx" }))
        await rename(partial, path)
      } catch (error) {
        await rm(partial, { force: true })
        await tidy(path)
        throw error
      }
    },

    async get(key, range) {
      const path = pathOf(key)
      try {
        const file = await open(path)
        return Readable.toWeb(file.createReadStream(range ?? {})) as ReadableStream<Uint8Array>
      } catch (error) {
        if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null
        throw error
      }
    },

    async delete(key) {
      const path = pathOf(key)
      await rm(path, { force: true })
      await tidy(path)
    },

    async check() {
      try {
        await tryOut(storage)
      } catch (error) {
        throw new Error(`Couldn't write to ${storage.label}: ${(error as Error).message}`)
      }
    },

    async close() {
      if (temporary) await rm(base, { recursive: true, force: true })
    },
  }
  return storage
}
