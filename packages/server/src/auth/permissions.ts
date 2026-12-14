export type Role = "owner" | "editor"
export type Scope = "read" | "drafts" | "write"

/**
 * What a route needs.
 * - `content`: published content
 * - `contentDrafts`: unpublished content
 * - `read`: the schema
 * - `drafts`: the media library and the schema's history
 * - `write`: changing and publishing content
 * - `account`: changing your own account
 * - `manage`: users, invites and tokens
 * - `schema`: changing content types, and the schema lock. Never for tokens.
 */
export type Permission = "content" | "contentDrafts" | "read" | "drafts" | "write" | "account" | "manage" | "schema"

/** Who is making a request. */
export type Access = { kind: "user"; id: string; role: Role } | { kind: "token"; id: string; scope: Scope } | PreviewAccess
/** A website showing drafts in the admin. The id is of whoever asked for the preview. */
export type PreviewAccess = { kind: "preview"; id: string }

const PUBLISHED: Permission[] = ["content", "read"]
const DRAFTS: Permission[] = [...PUBLISHED, "contentDrafts", "drafts"]
const CONTENT: Permission[] = [...DRAFTS, "write"]
const PREVIEW: ReadonlySet<Permission> = new Set(["content", "contentDrafts"])
const SCOPES: Record<Scope, ReadonlySet<Permission>> = {
  read: new Set(PUBLISHED),
  drafts: new Set(DRAFTS),
  write: new Set(CONTENT),
}
const ROLES: Record<Role, ReadonlySet<Permission>> = {
  editor: new Set([...CONTENT, "account"]),
  owner: new Set([...CONTENT, "account", "manage", "schema"]),
}

export function can(access: Access, permission: Permission): boolean {
  if (access.kind === "preview") return PREVIEW.has(permission)
  return (access.kind === "user" ? ROLES[access.role] : SCOPES[access.scope]).has(permission)
}
