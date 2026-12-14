import { isStorableText, type Issue } from "@powcket/schema/validate"
import type { Kysely } from "kysely"
import type { Db } from "../db/open.ts"
import { ApiError } from "../errors.ts"
import { lockSchema } from "../migrate/revisions.ts"
import { isPreviewKey, makePreviewKey, readPreviewKey } from "./preview.ts"
import type { Access, Role, Scope } from "./permissions.ts"
import { hashPassword, hashSecret, newCode, newSessionId, newToken, normalizeCode, verifyPassword } from "./secrets.ts"
import { INVITES, SESSIONS, TOKENS, USERS } from "./tables.ts"

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
export const SESSION_DAYS = 30
const INVITE_DAYS = 7

export type User = { id: string; email: string; name: string; role: Role; createdAt: string }
export type Invite = { id: string; role: Role; createdAt: string; expiresAt: string }
export type Token = {
  id: string
  name: string
  scope: Scope
  /** The last characters, to recognise it by. */
  ending: string
  createdAt: string
  /** Correct to the hour. */
  lastUsedAt: string | null
}
export type NewAccount = { code: string; email: string; name: string; password: string }
export type AccountChange = { name?: string; password?: string; currentPassword?: string }

/**
 * Accounts, sessions, invites and API tokens. Input is checked here, so it can come straight from a request.
 * Codes, session ids and tokens are only returned when they are created.
 */
export interface Auth {
  /** True until there is an owner. */
  needsSetup(): Promise<boolean>
  /** Makes a code that creates the first owner. Null once there is one. */
  createSetupCode(): Promise<string | null>
  /** Creates an account with a setup code or an invite. */
  join(input: NewAccount): Promise<{ user: User; session: string }>
  /** Null if the email or the password is wrong. */
  login(email: string, password: string): Promise<{ user: User; session: string } | null>
  logout(session: string): Promise<void>
  userForSession(session: string): Promise<User | null>
  /** Changing the password ends the user's other sessions. */
  updateAccount(userId: string, session: string, change: AccountChange): Promise<User>
  listUsers(): Promise<User[]>
  /** Someone who stops being an owner also loses the invites they made, so they can't use one to come back. */
  setRole(userId: string, role: Role): Promise<User>
  /** Ends the user's sessions and the invites they made. */
  removeUser(userId: string): Promise<void>
  /** `createdBy` is the id of the owner who makes it, if that isn't done in the terminal. */
  createInvite(role: Role, createdBy?: string): Promise<{ invite: Invite; code: string }>
  /** Invites that can still be used. */
  listInvites(): Promise<Invite[]>
  removeInvite(id: string): Promise<void>
  createToken(input: { name: string; scope: Scope }): Promise<{ token: Token; secret: string }>
  listTokens(): Promise<Token[]>
  removeToken(id: string): Promise<void>
  /** For an API token or a preview key. */
  accessForToken(secret: string): Promise<Access | null>
  /** A key that reads content, also drafts, for an hour. */
  createPreviewKey(userId: string): Promise<string>
}

export function createAuth(db: Db, options: { now?: () => Date } = {}): Auth {
  const { kysely } = db
  const { now = () => new Date() } = options
  const inFuture = (ms: number) => new Date(now().getTime() + ms).toISOString()

  /** Runs `work` while no other process can change accounts. Don't hash passwords in it, it would block everyone. */
  const locked = <T>(work: (trx: Kysely<any>) => Promise<T>): Promise<T> =>
    kysely.transaction().execute(async (trx) => {
      await lockSchema(trx, db.kind)
      return work(trx)
    })

  let pausedUntil = 0
  /** Runs an update that can be missed. Reading has to keep working while the database can't be written to. */
  async function tryUpdate(work: () => Promise<unknown>): Promise<void> {
    if (now().getTime() < pausedUntil) return
    try {
      await work()
    } catch (error) {
      pausedUntil = now().getTime() + MINUTE // waiting for a locked database on every request would stop the server
      console.error("Couldn't save when a session or token was last used:", (error as Error).message)
    }
  }

  const hasOwner = async (trx: Kysely<any>) =>
    (await trx.selectFrom(USERS).select("id").where("role", "=", "owner").limit(1).executeTakeFirst()) !== undefined

  async function findUser(trx: Kysely<any>, id: string): Promise<User> {
    const row = await trx.selectFrom(USERS).selectAll().where("id", "=", id).executeTakeFirst()
    if (!row) throw new ApiError("not_found", "There is no user with this id")
    return toUser(row)
  }

  async function keepAnOwner(trx: Kysely<any>, leaving: User): Promise<void> {
    if (leaving.role !== "owner") return
    const owners = await trx.selectFrom(USERS).select("id").where("role", "=", "owner").limit(2).execute()
    if (owners.length < 2) throw new ApiError("conflict", "This is the only owner. Make someone else an owner first.")
  }

  async function startSession(trx: Kysely<any>, userId: string): Promise<string> {
    const session = newSessionId()
    await trx.deleteFrom(SESSIONS).where("expiresAt", "<=", now().toISOString()).execute()
    await trx
      .insertInto(SESSIONS)
      .values({ sessionHash: hashSecret(session), userId, expiresAt: inFuture(SESSION_DAYS * DAY) })
      .execute()
    return session
  }

  async function removeOne(table: string, id: string, what: string): Promise<void> {
    const removed = await kysely.deleteFrom(table).where("id", "=", id).executeTakeFirst()
    if (Number(removed.numDeletedRows) === 0) throw new ApiError("not_found", `There is no ${what} with this id`)
  }

  return {
    needsSetup: async () => !(await hasOwner(kysely)),

    createSetupCode: () =>
      locked(async (trx) => {
        if (await hasOwner(trx)) return null
        const code = newCode()
        await trx
          .insertInto(INVITES)
          .values({ id: crypto.randomUUID(), codeHash: hashCode(code), role: "owner", createdAt: now().toISOString() })
          .execute()
        return code
      }),

    async join(input) {
      const { code, email, name, password } = check<NewAccount>(input, {
        code: (value) => (isStorableText(value) && normalizeCode(value) !== "" ? normalizeCode(value) : undefined),
        email: readEmail,
        name: readName,
        password: readPassword,
      })
      const passwordHash = await hashPassword(password)
      return locked(async (trx) => {
        const invite = await trx.selectFrom(INVITES).selectAll().where("codeHash", "=", hashCode(code)).executeTakeFirst()
        const isUsable =
          invite && (invite.expiresAt === null ? !(await hasOwner(trx)) : invite.expiresAt > now().toISOString())
        if (!isUsable) throw new ApiError("forbidden", "This code doesn't exist, has expired or was already used")
        if (await trx.selectFrom(USERS).select("id").where("email", "=", email).executeTakeFirst()) {
          const message = "already has an account"
          throw new ApiError("conflict", `"${email}" ${message}`, [{ path: "email", message }])
        }
        const user: User = { id: crypto.randomUUID(), email, name, role: invite.role, createdAt: now().toISOString() }
        await trx.insertInto(USERS).values({ ...user, passwordHash }).execute()
        await trx.deleteFrom(INVITES).where("id", "=", invite.id).execute()
        if (user.role === "owner") await trx.deleteFrom(INVITES).where("expiresAt", "is", null).execute()
        return { user, session: await startSession(trx, user.id) }
      })
    },

    async login(email, password) {
      const address = readEmail(email)
      const find = (trx: Kysely<any>) => trx.selectFrom(USERS).selectAll().where("email", "=", address).executeTakeFirst()
      const row = address === undefined ? undefined : await find(kysely)
      if (!(await verifyPassword(password, row?.passwordHash)) || !row) return null
      return locked(async (trx) => {
        // The password may have been changed in the meantime, which is meant to keep the old one out.
        if ((await find(trx))?.passwordHash !== row.passwordHash) return null
        return { user: toUser(row), session: await startSession(trx, row.id) }
      })
    },

    async logout(session) {
      await kysely.deleteFrom(SESSIONS).where("sessionHash", "=", hashSecret(session)).execute()
    },

    async userForSession(session) {
      const sessionHash = hashSecret(session)
      const row = await kysely
        .selectFrom(`${SESSIONS} as session`)
        .innerJoin(`${USERS} as user`, "user.id", "session.userId")
        .selectAll("user")
        .select("session.expiresAt")
        .where("session.sessionHash", "=", sessionHash)
        .executeTakeFirst()
      if (!row || row.expiresAt <= now().toISOString()) return null
      if (row.expiresAt < inFuture((SESSION_DAYS - 1) * DAY))
        await tryUpdate(() =>
          kysely
            .updateTable(SESSIONS)
            .set({ expiresAt: inFuture(SESSION_DAYS * DAY) })
            .where("sessionHash", "=", sessionHash)
            .execute(),
        )
      return toUser(row)
    },

    async updateAccount(userId, session, input) {
      const { name, password, currentPassword } = check<AccountChange>(
        input,
        { name: readName, password: readPassword, currentPassword: readText },
        true,
      )
      let passwordHash: string | undefined
      let previousHash: string | undefined
      if (password !== undefined) {
        const row = await kysely.selectFrom(USERS).select("passwordHash").where("id", "=", userId).executeTakeFirst()
        previousHash = row?.passwordHash
        if (currentPassword === undefined || !(await verifyPassword(currentPassword, previousHash)))
          throw invalid([{ path: "currentPassword", message: "isn't your current password" }])
        passwordHash = await hashPassword(password)
      }
      return locked(async (trx) => {
        const user = await findUser(trx, userId)
        if (passwordHash !== undefined) {
          const { numUpdatedRows } = await trx
            .updateTable(USERS)
            .set({ passwordHash })
            .where("id", "=", userId)
            .where("passwordHash", "=", previousHash)
            .executeTakeFirst()
          if (Number(numUpdatedRows) === 0) throw new ApiError("conflict", "The password was just changed somewhere else")
          await trx
            .deleteFrom(SESSIONS)
            .where("userId", "=", userId)
            .where("sessionHash", "!=", hashSecret(session))
            .execute()
        }
        if (name === undefined) return user
        await trx.updateTable(USERS).set({ name }).where("id", "=", userId).execute()
        return { ...user, name }
      })
    },

    async listUsers() {
      const rows = await kysely.selectFrom(USERS).selectAll().orderBy("createdAt").orderBy("id").execute()
      return rows.map(toUser)
    },

    async setRole(userId, input) {
      const { role } = check<{ role: Role }>({ role: input }, { role: readRole })
      return locked(async (trx) => {
        const user = await findUser(trx, userId)
        if (role !== "owner") {
          await keepAnOwner(trx, user)
          await trx.deleteFrom(INVITES).where("createdBy", "=", userId).execute()
        }
        await trx.updateTable(USERS).set({ role }).where("id", "=", userId).execute()
        return { ...user, role }
      })
    },

    removeUser: (userId) =>
      locked(async (trx) => {
        await keepAnOwner(trx, await findUser(trx, userId))
        await trx.deleteFrom(SESSIONS).where("userId", "=", userId).execute()
        await trx.deleteFrom(INVITES).where("createdBy", "=", userId).execute()
        await trx.deleteFrom(USERS).where("id", "=", userId).execute()
      }),

    async createInvite(input, createdBy) {
      const { role } = check<{ role: Role }>({ role: input }, { role: readRole })
      const code = newCode()
      const createdAt = now().toISOString()
      const invite: Invite = { id: crypto.randomUUID(), role, createdAt, expiresAt: inFuture(INVITE_DAYS * DAY) }
      return locked(async (trx) => {
        // Someone may have removed them since their request was allowed.
        if (createdBy !== undefined && (await findUser(trx, createdBy).catch(() => null))?.role !== "owner")
          throw new ApiError("forbidden", "Only owners can invite people")
        await trx.deleteFrom(INVITES).where("expiresAt", "<=", createdAt).execute()
        await trx.insertInto(INVITES).values({ ...invite, codeHash: hashCode(code), createdBy: createdBy ?? null }).execute()
        return { invite, code }
      })
    },

    async listInvites() {
      const rows = await kysely
        .selectFrom(INVITES)
        .select(["id", "role", "createdAt", "expiresAt"])
        .where("expiresAt", ">", now().toISOString()) // leaves out setup codes too
        .orderBy("createdAt")
        .orderBy("id")
        .execute()
      return rows.map(({ id, role, createdAt, expiresAt }) => ({ id, role, createdAt, expiresAt }))
    },

    removeInvite: (id) => removeOne(INVITES, id, "invite"),

    async createToken(input) {
      const { name, scope } = check<{ name: string; scope: Scope }>(input, { name: readName, scope: readScope })
      const secret = newToken()
      const token: Token = {
        id: crypto.randomUUID(),
        name,
        scope,
        ending: secret.slice(-4),
        createdAt: now().toISOString(),
        lastUsedAt: null,
      }
      await kysely.insertInto(TOKENS).values({ ...token, tokenHash: hashSecret(secret) }).execute()
      return { token, secret }
    },

    async listTokens() {
      const rows = await kysely.selectFrom(TOKENS).selectAll().orderBy("createdAt").orderBy("id").execute()
      return rows.map(({ tokenHash: _hash, ...token }) => token as Token)
    },

    removeToken: (id) => removeOne(TOKENS, id, "token"),

    createPreviewKey: (userId) => makePreviewKey(kysely, userId, now()),

    async accessForToken(secret) {
      if (isPreviewKey(secret)) {
        const id = await readPreviewKey(kysely, secret, now())
        const user = id === null ? undefined : await kysely.selectFrom(USERS).select("id").where("id", "=", id).executeTakeFirst()
        return user ? { kind: "preview", id: user.id } : null
      }
      const row = await kysely.selectFrom(TOKENS).selectAll().where("tokenHash", "=", hashSecret(secret)).executeTakeFirst()
      if (!row) return null
      if (row.lastUsedAt === null || row.lastUsedAt <= inFuture(-HOUR))
        await tryUpdate(() =>
          kysely.updateTable(TOKENS).set({ lastUsedAt: now().toISOString() }).where("id", "=", row.id).execute(),
        )
      return { kind: "token", id: row.id, scope: row.scope }
    },
  }
}

const hashCode = (code: string) => hashSecret(normalizeCode(code))

/** Leaves out the password hash. */
const toUser = ({ id, email, name, role, createdAt }: Record<string, any>): User => ({ id, email, name, role, createdAt })

/** Returns the usable form of a value, or undefined if it isn't allowed. */
type Read = (value: unknown) => unknown

const PROBLEMS: Record<string, string> = {
  code: "must be a setup code or an invite code",
  email: "must be an email address",
  name: "must be 1 to 100 characters",
  password: "must be 10 to 200 characters",
  currentPassword: "must be text",
  role: 'must be "owner" or "editor"',
  scope: 'must be "read", "drafts" or "write"',
}

const readText: Read = (value) => (typeof value === "string" ? value : undefined)
const readEmail = (value: unknown): string | undefined => {
  const email = isStorableText(value) ? value.trim().toLowerCase() : ""
  return email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : undefined
}
const readName: Read = (value) => {
  const name = isStorableText(value) ? value.trim() : ""
  return name.length >= 1 && name.length <= 100 ? name : undefined
}
const readPassword: Read = (value) =>
  typeof value === "string" && value.length >= 10 && value.length <= 200 ? value : undefined
const readRole: Read = (value) => (value === "owner" || value === "editor" ? value : undefined)
const readScope: Read = (value) => (value === "read" || value === "drafts" || value === "write" ? value : undefined)

/** Checks every field of an input at once. With `partial`, fields may be missing. */
function check<T extends object>(input: unknown, fields: { [K in keyof T]-?: Read }, partial = false): T {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw invalid([{ path: "input", message: "must be an object" }])
  const given = input as Record<string, unknown>
  const issues: Issue[] = []
  const checked: Record<string, unknown> = {}
  for (const [name, read] of Object.entries<Read>(fields)) {
    if (partial && given[name] === undefined) continue
    checked[name] = read(given[name])
    if (checked[name] === undefined) issues.push({ path: name, message: PROBLEMS[name]! })
  }
  for (const name of Object.keys(given))
    if (!Object.hasOwn(fields, name)) issues.push({ path: name, message: "is not a known setting" })
  if (issues.length > 0) throw invalid(issues)
  return checked as T
}

function invalid(issues: Issue[]): ApiError {
  return new ApiError("invalid", issues.map((issue) => `"${issue.path}" ${issue.message}`).join("; "), issues)
}
