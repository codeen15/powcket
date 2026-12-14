// Checks that a release tag matches the version of all three published packages.
//
//   node scripts/check-version.ts <tag>
//
// Exits 0 when the tag is `v` plus the version every package has, and 1 with a message naming each package that
// differs otherwise. The release workflow runs this before publishing anything.
import { readFileSync } from "node:fs"

export type Manifest = { name: string; version: string }

const PACKAGE_DIRS = ["packages/schema", "packages/sdk", "packages/server"]
const ROOT = new URL("../", import.meta.url)

/** Reads the name and version of each published package below `root`, a folder URL ending in a slash. */
export function readManifests(root: URL = ROOT): Manifest[] {
  return PACKAGE_DIRS.map((dir) => {
    const { name, version } = JSON.parse(readFileSync(new URL(`${dir}/package.json`, root), "utf8"))
    return { name, version }
  })
}

/** The problems with releasing `tag` for these packages, one message each. Empty when the release can go ahead. */
export function checkVersion(tag: string, manifests: Manifest[]): string[] {
  if (!tag.startsWith("v")) return [`The tag "${tag}" must be "v" and the version, such as v${manifests[0]?.version}.`]
  const version = tag.slice(1)
  return manifests
    .filter((manifest) => manifest.version !== version)
    .map((manifest) => `${manifest.name} is at version ${manifest.version}, but the tag ${tag} is for ${version}.`)
}

if (import.meta.main) {
  const tag = process.argv[2]
  if (!tag) {
    console.error("Usage: node scripts/check-version.ts <tag>")
    process.exit(2)
  }
  const problems = checkVersion(tag, readManifests())
  if (problems.length > 0) {
    console.error(problems.join("\n"))
    process.exit(1)
  }
  console.log(`${tag} matches the version of every package.`)
}
