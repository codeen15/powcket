import { mkdir, stat, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Io, Settings } from "../cli.ts"
import { STARTER_SITE } from "../site/starter.ts"
import { CliError, UsageError } from "./output.ts"

/** `powcket site init`: a small website next to the schema file, to start from. */
export async function site({ schemaPath, words }: Settings, io: Io): Promise<number> {
  if (words[0] !== "init") throw new UsageError("Use `powcket site init` to make a website next to the schema file.")
  const dir = join(dirname(schemaPath), "site")
  if (await stat(dir).then(() => true, () => false)) throw new CliError("There is already a site folder here, so nothing was written.")
  for (const [path, content] of Object.entries(STARTER_SITE)) {
    const file = join(dir, ...path.split("/"))
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content, { flag: "wx" })
  }
  io.out(`Made a website in ${dir}.
Restart \`powcket dev\` to see it, and change site/site.json to your website's name and address.`)
  return 0
}
