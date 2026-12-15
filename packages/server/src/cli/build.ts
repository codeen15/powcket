import type { Io, Settings } from "../cli.ts"
import { databaseExists } from "../db/open.ts"
import { buildSite } from "../site/build.ts"
import { formatProblem } from "../site/problems.ts"
import { siteDirOf } from "../site/read.ts"
import { contentFromDatabase, contentFromServer } from "../site/sources.ts"
import { CliError } from "./output.ts"
import { tokenFromEnv } from "./remote.ts"

/** Writes the website in `site/` with published content, as files any host can serve. */
export async function build(settings: Settings, io: Io): Promise<number> {
  const { schemaPath, databaseUrl, url, files, publicUrl, out, strict } = settings
  const siteDir = siteDirOf(schemaPath)
  if (!siteDir) throw new CliError(`There is no site folder next to ${schemaPath}. Run \`powcket site init\` to make one.`)
  if (url === undefined && !databaseExists(databaseUrl))
    throw new CliError(`There is no database at ${databaseUrl}. Give one with --database, or build from a running server with --url.`)
  const content = url !== undefined ? await contentFromServer(url, tokenFromEnv("read")) : await contentFromDatabase({ databaseUrl, files, publicUrl })
  let result
  try {
    result = await buildSite({ siteDir, out, strict, content, signal: io.signal })
  } finally {
    await content.close()
  }
  if (result.warnings.length > 0) io.error(result.warnings.map(formatProblem).join("\n"))
  if (strict && result.warnings.length > 0) return 1
  const pages = result.pages === 1 ? "1 page" : `${result.pages} pages`
  io.out(`Built ${pages} in ${(result.ms / 1000).toFixed(1)} seconds to ${out}.`)
  return 0
}
