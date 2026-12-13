export type Role = "owner" | "editor"
export type Scope = "read" | "drafts" | "write"

/**
 * What a route needs.
 * - `read`: published content and the schema
 * - `drafts`: unpublished content and the schema's history
 * - `write`: changing and publishing content
 * - `account`: changing your own account
 * - `manage`: users, invites and tokens
 * - `schema`: changing content types, and the schema lock. Never for tokens.
 */
export type Permission = "read" | "drafts" | "write" | "account" | "manage" | "schema"

/** Who is making a request. */
export type Access = { kind: "user"; id: string; role: Role } | { kind: "token"; id: string; scope: Scope }

const CONTENT: Permission[] = ["read", "drafts", "write"]
const SCOPES: Record<Scope, ReadonlySet<Permission>> = {
  read: new Set(["read"]),
  drafts: new Set(["read", "drafts"]),
  write: new Set(CONTENT),
}
const ROLES: Record<Role, ReadonlySet<Permission>> = {
  editor: new Set([...CONTENT, "account"]),
  owner: new Set([...CONTENT, "account", "manage", "schema"]),
}

export function can(access: Access, permission: Permission): boolean {
  return (access.kind === "user" ? ROLES[access.role] : SCOPES[access.scope]).has(permission)
}
