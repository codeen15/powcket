import { randomBytes } from "node:crypto"
import { createWriteStream } from "node:fs"
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as WebStream } from "node:stream/web"
import { CliError } from "../cli/output.ts"
import { SiteError, type Place } from "./problems.ts"

/** The file that marks a folder as made by `powcket build`, which may then replace it. */
export const MARK = ".powcket-build"

/** A website being written. Nothing changes where it goes until `finish`. */
export interface Output {
  /** `path` is relative, with /. Throws a SiteError if it is already taken, also when only capitals differ. */
  write(path: string, content: string | Uint8Array | ReadableStream<Uint8Array>, from: Place): Promise<void>
  /** Replaces the old output with the new one. */
  finish(): Promise<void>
  /** Leaves the old output as it was. */
  discard(): Promise<void>
}

/** Starts writing a website, in a folder next to `dir` so that replacing it is a rename. */
export async function openOutput(dir: string): Promise<Output> {
  const out = resolve(dir)
  const existing = await readdir(out).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null
    throw error
  })
  if (existing && existing.length > 0 && !existing.includes(MARK))
    throw new CliError(`${dir} isn't empty and wasn't made by powcket, so it was left alone. Choose another folder with --out.`)

  const temporary = `${out}.powcket-${randomBytes(4).toString("hex")}`
  await mkdir(temporary, { recursive: true })
  await writeFile(join(temporary, MARK), "Made by `powcket build`, which replaces this folder each time.\n")
  // Hosts such as Windows and macOS see Index.html and index.html as one file.
  const written = new Set<string>([MARK])
  const remove = (path: string) => rm(path, { recursive: true, force: true, maxRetries: 10 })

  return {
    async write(path, content, from) {
      const key = path.toLowerCase()
      if (written.has(key)) throw new SiteError([{ ...from, message: `Two things would be written to ${path}.` }])
      written.add(key)
      const file = join(temporary, ...path.split("/"))
      if (relative(temporary, file).split(sep)[0] === ".." || isAbsolute(relative(temporary, file)))
        throw new SiteError([{ ...from, message: `${path} isn't inside the website's folder.` }])
      await mkdir(dirname(file), { recursive: true })
      if (typeof content === "string" || content instanceof Uint8Array) await writeFile(file, content)
      else await pipeline(Readable.fromWeb(content as WebStream<Uint8Array>), createWriteStream(file))
    },
    async finish() {
      const old = existing ? `${out}.powcket-old-${randomBytes(4).toString("hex")}` : null
      if (old) await rename(out, old)
      try {
        await rename(temporary, out)
      } catch (error) {
        if (old) await rename(old, out)
        await remove(temporary)
        throw error
      }
      if (old) await remove(old)
    },
    discard: () => remove(temporary),
  }
}
