import { expect, test } from "vitest"
import { createAuth, type NewAccount } from "../src/auth/auth.ts"
import { createAuthTables } from "../src/auth/tables.ts"
import type { Db } from "../src/db/open.ts"
import { describeEachDb, dump, type OpenDb } from "./databases.ts"
import { failure } from "./failure.ts"

const DAY = 24 * 60 * 60 * 1000
const PASSWORD = "correct horse"

async function setUp(open: OpenDb) {
  const db: Db = await open()
  await createAuthTables(db)
  const clock = { time: Date.parse("2026-01-01T00:00:00Z") }
  const auth = createAuth(db, { now: () => new Date(clock.time) })
  const account = (code: string, name = "ann", more: Partial<NewAccount> = {}): NewAccount => ({
    code,
    email: `${name}@example.com`,
    name,
    password: PASSWORD,
    ...more,
  })
  const owner = async (name = "ann") => {
    const code = (await auth.createSetupCode()) ?? (await auth.createInvite("owner")).code
    return auth.join(account(code, name))
  }
  return { db, auth, clock, account, owner }
}

describeEachDb("auth", (open) => {
  test("the setup code makes the first owner, works once, and is null after that", async () => {
    const { auth, account } = await setUp(open)
    expect(await auth.needsSetup()).toBe(true)
    const code = (await auth.createSetupCode())!
    const { user, session } = await auth.join(account(code.toLowerCase(), "ann", { email: " Ann@Example.com " }))
    expect(user).toEqual({
      id: expect.any(String),
      email: "ann@example.com",
      name: "ann",
      role: "owner",
      createdAt: "2026-01-01T00:00:00.000Z",
    })
    expect(await auth.userForSession(session)).toEqual(user)
    expect(await auth.needsSetup()).toBe(false)
    expect(await auth.createSetupCode()).toBeNull()
    expect(await failure(auth.join(account(code, "bob")))).toEqual({ code: "forbidden", paths: [] })
    expect(await auth.listUsers()).toEqual([user])
  })

  test("setup codes from two starts both work, but only one account can use them", async () => {
    const { auth, account } = await setUp(open)
    const [one, two] = [(await auth.createSetupCode())!, (await auth.createSetupCode())!]
    expect(await auth.listInvites()).toEqual([])
    const results = await Promise.allSettled([auth.join(account(two, "ann")), auth.join(account(one, "bob"))])
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"])
    expect(await auth.listUsers()).toHaveLength(1)
  })

  test("an invite makes an account with its role, once", async () => {
    const { auth, account, owner } = await setUp(open)
    await owner()
    const { invite, code } = await auth.createInvite("editor")
    expect(invite).toEqual({
      id: expect.any(String),
      role: "editor",
      createdAt: "2026-01-01T00:00:00.000Z",
      expiresAt: "2026-01-08T00:00:00.000Z",
    })
    expect(await auth.listInvites()).toEqual([invite])
    expect((await auth.join(account(code, "bob"))).user.role).toBe("editor")
    expect(await auth.listInvites()).toEqual([])
    expect((await failure(auth.join(account(code, "eve")))).code).toBe("forbidden")
    expect(await failure(auth.createInvite("admin" as any))).toEqual({ code: "invalid", paths: ["role"] })

    const removed = await auth.createInvite("editor")
    await auth.removeInvite(removed.invite.id)
    expect((await failure(auth.join(account(removed.code, "eve")))).code).toBe("forbidden")
    expect((await failure(auth.removeInvite(removed.invite.id))).code).toBe("not_found")
  })

  test("an editor who joins first doesn't use up the setup code", async () => {
    const { auth, account } = await setUp(open)
    const setup = (await auth.createSetupCode())!
    await auth.join(account((await auth.createInvite("editor")).code, "ed"))
    expect(await auth.needsSetup()).toBe(true)
    const later = (await auth.createSetupCode())!
    expect((await auth.join(account(setup, "ann"))).user.role).toBe("owner")
    expect(await auth.needsSetup()).toBe(false)
    expect((await failure(auth.join(account(later, "eve")))).code).toBe("forbidden")
  })

  test("invites end when the owner who made them is removed or becomes an editor", async () => {
    const { auth, account, owner } = await setUp(open)
    const [ann, bob, cat] = [(await owner("ann")).user, (await owner("bob")).user, (await owner("cat")).user]
    const fromAnn = await auth.createInvite("owner", ann.id)
    const fromBob = await auth.createInvite("owner", bob.id)
    const fromCat = await auth.createInvite("editor", cat.id)
    const fromTerminal = await auth.createInvite("editor")
    await auth.removeUser(ann.id)
    await auth.setRole(bob.id, "editor")
    for (const { code } of [fromAnn, fromBob])
      expect((await failure(auth.join(account(code, "eve")))).code).toBe("forbidden")
    for (const id of [ann.id, bob.id]) expect((await failure(auth.createInvite("owner", id))).code).toBe("forbidden")
    const left = (await auth.listInvites()).map((invite) => invite.id).sort()
    expect(left).toEqual([fromCat.invite.id, fromTerminal.invite.id].sort())
  })

  test("an expired, used or made-up code gives the same error", async () => {
    const { auth, clock, account, owner } = await setUp(open)
    await owner()
    const used = (await auth.createInvite("editor")).code
    await auth.join(account(used, "bob"))
    const expired = (await auth.createInvite("owner")).code
    clock.time += 7 * DAY
    expect(await auth.listInvites()).toEqual([])
    const messages = await Promise.all(
      [used, expired, "ABCDE-ABCDE-ABCDE-ABCDE"].map((code) =>
        auth.join(account(code, "eve")).then(
          () => "joined",
          (error) => `${error.code}: ${error.message}`,
        ),
      ),
    )
    expect(new Set(messages).size).toBe(1)
    expect(messages[0]).toMatch(/^forbidden: /)
  })

  test("a taken email is a conflict, and the invite still works afterwards", async () => {
    const { auth, account, owner } = await setUp(open)
    await owner("ann")
    const { code } = await auth.createInvite("editor")
    expect(await failure(auth.join(account(code, "bob", { email: "ANN@example.com" })))).toEqual({
      code: "conflict",
      paths: ["email"],
    })
    expect((await auth.join(account(code, "bob"))).user.name).toBe("bob")
  })

  test("reports every problem with a new account at once", async () => {
    const { auth, account } = await setUp(open)
    const code = (await auth.createSetupCode())!
    const wrong = { code: "", email: "ann", name: " ", password: "short" }
    expect(await failure(auth.join(wrong))).toEqual({ code: "invalid", paths: ["code", "email", "name", "password"] })
    for (const input of [null, [], "x", {}, { code: 1, email: {}, name: [], password: 5 }] as any[])
      expect((await failure(auth.join(input))).code).toBe("invalid")
    for (const [field, value] of [
      ["email", "a@b@c"],
      ["email", "@b"],
      ["email", "a@"],
      ["email", "a b@c"],
      ["email", `${"a".repeat(253)}@b`],
      ["email", "a\u0000@b"],
      ["name", "x".repeat(101)],
      ["name", "\u0000"],
      ["password", "x".repeat(201)],
    ] as const)
      expect([value, await failure(auth.join(account(code, "ann", { [field]: value })))]).toEqual([
        value,
        { code: "invalid", paths: [field] },
      ])
    expect(await failure(auth.join({ ...account(code), role: "owner" } as any))).toEqual({ code: "invalid", paths: ["role"] })
    expect(await auth.needsSetup()).toBe(true)
  })

  test("login ignores the case of the email, and returns null for a wrong password or an unknown email", async () => {
    const { auth, owner } = await setUp(open)
    const { user } = await owner("ann")
    const result = (await auth.login(" ANN@example.com", PASSWORD))!
    expect(result.user).toEqual(user)
    expect(await auth.userForSession(result.session)).toEqual(user)
    expect(await auth.login("ann@example.com", "wrong horse")).toBeNull()
    for (const email of ["bob@example.com", "", "\u0000@x", "nope"]) expect(await auth.login(email, PASSWORD)).toBeNull()
  })

  test("a session ends after logout, after 30 days, and when its user is removed", async () => {
    const { auth, clock, owner } = await setUp(open)
    const ann = await owner("ann")
    const bob = await owner("bob")
    const other = (await auth.login("ann@example.com", PASSWORD))!
    await auth.logout(other.session)
    expect(await auth.userForSession(other.session)).toBeNull()
    expect(await auth.userForSession(ann.session)).not.toBeNull()
    expect(await auth.userForSession("made up")).toBeNull()
    await auth.removeUser(bob.user.id)
    expect(await auth.userForSession(bob.session)).toBeNull()
    clock.time += 30 * DAY
    expect(await auth.userForSession(ann.session)).toBeNull()
  })

  test("using a session extends it", async () => {
    const { auth, clock, owner } = await setUp(open)
    const { session } = await owner()
    clock.time += 29 * DAY
    expect(await auth.userForSession(session)).not.toBeNull()
    clock.time += 29 * DAY
    expect(await auth.userForSession(session)).not.toBeNull()
  })

  test("changing a password needs the current one, and ends other sessions but not this one", async () => {
    const { auth, owner } = await setUp(open)
    const { user, session } = await owner()
    const other = (await auth.login(user.email, PASSWORD))!
    const change = (input: any) => auth.updateAccount(user.id, session, input)
    expect((await change({ name: "Ann B" })).name).toBe("Ann B")
    expect(await auth.userForSession(other.session)).toMatchObject({ name: "Ann B" })

    const password = "battery staple"
    for (const currentPassword of [undefined, "wrong horse"])
      expect(await failure(change({ password, currentPassword }))).toEqual({ code: "invalid", paths: ["currentPassword"] })
    expect(await failure(change({ password: "short", currentPassword: PASSWORD, name: "" }))).toEqual({
      code: "invalid",
      paths: ["name", "password"],
    })
    expect(await failure(change({ role: "owner" }))).toEqual({ code: "invalid", paths: ["role"] })
    expect(await auth.userForSession(other.session)).not.toBeNull()

    await change({ password, currentPassword: PASSWORD })
    expect(await auth.userForSession(session)).not.toBeNull()
    expect(await auth.userForSession(other.session)).toBeNull()
    expect(await auth.login(user.email, PASSWORD)).toBeNull()
    expect(await auth.login(user.email, password)).not.toBeNull()
  })

  test("the last owner can't be removed or become an editor, also when two owners leave at once", async () => {
    const { auth, owner } = await setUp(open)
    const ann = (await owner("ann")).user
    expect((await failure(auth.removeUser(ann.id))).code).toBe("conflict")
    expect((await failure(auth.setRole(ann.id, "editor"))).code).toBe("conflict")
    expect((await auth.setRole(ann.id, "owner")).role).toBe("owner")
    const bob = (await owner("bob")).user
    const results = await Promise.allSettled([auth.removeUser(ann.id), auth.setRole(bob.id, "editor")])
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"])
    expect((await auth.listUsers()).filter((user) => user.role === "owner")).toHaveLength(1)
    expect((await failure(auth.removeUser("nobody"))).code).toBe("not_found")
    expect((await failure(auth.setRole("nobody", "editor"))).code).toBe("not_found")
    expect(await failure(auth.setRole(ann.id, "admin" as any))).toEqual({ code: "invalid", paths: ["role"] })
  })

  test("a token gives its scope until it is removed, and outlives whoever created it", async () => {
    const { auth, clock, owner } = await setUp(open)
    const ann = (await owner("ann")).user
    await owner("bob")
    const { token, secret } = await auth.createToken({ name: " Website ", scope: "drafts" })
    expect(token).toEqual({
      id: expect.any(String),
      name: "Website",
      scope: "drafts",
      ending: secret.slice(-4),
      createdAt: "2026-01-01T00:00:00.000Z",
      lastUsedAt: null,
    })
    await auth.removeUser(ann.id)
    expect(await auth.accessForToken(secret)).toEqual({ kind: "token", id: token.id, scope: "drafts" })
    const lastUsed = async () => (await auth.listTokens())[0]?.lastUsedAt
    expect(await lastUsed()).toBe("2026-01-01T00:00:00.000Z")
    clock.time += 59 * 60 * 1000
    await auth.accessForToken(secret)
    expect(await lastUsed()).toBe("2026-01-01T00:00:00.000Z")
    clock.time += 60 * 1000
    await auth.accessForToken(secret)
    expect(await lastUsed()).toBe("2026-01-01T01:00:00.000Z")

    expect(await auth.accessForToken(`${secret}x`)).toBeNull()
    await auth.removeToken(token.id)
    expect(await auth.accessForToken(secret)).toBeNull()
    expect(await auth.listTokens()).toEqual([])
    expect((await failure(auth.removeToken(token.id))).code).toBe("not_found")
    expect(await failure(auth.createToken({ name: "", scope: "all" as any }))).toEqual({
      code: "invalid",
      paths: ["name", "scope"],
    })
  })

  test("no table contains a readable secret", async () => {
    const { db, auth, owner } = await setUp(open)
    const setup = (await auth.createSetupCode())!
    const before = JSON.stringify(await dump(db))
    const { session } = await owner()
    const invite = (await auth.createInvite("editor")).code
    const { secret } = await auth.createToken({ name: "site", scope: "read" })
    const tables = before + JSON.stringify(await dump(db))
    expect(tables).toContain("ann@example.com")
    for (const hidden of [setup, invite, setup.replaceAll("-", ""), invite.replaceAll("-", ""), session, secret, PASSWORD])
      expect(tables).not.toContain(hidden)
  })

  test("creating the tables twice keeps what is in them", async () => {
    const { db, auth, owner } = await setUp(open)
    await owner()
    await auth.createToken({ name: "site", scope: "read" })
    const before = await dump(db)
    await Promise.all([createAuthTables(db), createAuthTables(db)])
    expect(await dump(db)).toEqual(before)
  })
})
