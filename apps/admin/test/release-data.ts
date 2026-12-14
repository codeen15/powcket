import type { Release, ReleaseItem } from "../src/api/releases.ts"

/** An entry of a release as the API gives it. */
export const releaseItem = (change: Partial<ReleaseItem> = {}): ReleaseItem => ({
  type: "posts",
  entryId: "a",
  title: "Spring opening",
  action: "publish",
  addedAt: "2026-12-01T00:00:00.000Z",
  addedBy: { kind: "user", name: "Ada" },
  notes: [],
  issues: [],
  publishedVersion: null,
  ...change,
})

/** A release as the API gives it. */
export const release = (change: Partial<Release> = {}): Release => ({
  id: "r1",
  name: "Spring launch",
  status: "open",
  items: change.list?.length ?? 0,
  publishAt: null,
  publishedAt: null,
  late: false,
  scheduledBy: null,
  publishedBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  problems: [],
  list: [],
  ...change,
})
