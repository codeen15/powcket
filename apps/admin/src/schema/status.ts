export type Status = "draft" | "published" | "changed"

/** Never published is a draft. Published at the current version is published. Saved since then is changed. */
export function statusOf(entry: { version: number; publishedVersion: number | null }): Status {
  if (entry.publishedVersion === null) return "draft"
  return entry.publishedVersion === entry.version ? "published" : "changed"
}
