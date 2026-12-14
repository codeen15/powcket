import { expect, test } from "vitest"
import { createAuth } from "../src/auth/auth.ts"
import { createAuthTables } from "../src/auth/tables.ts"
import { SETTINGS } from "../src/migrate/lock.ts"
import { describeEachDb, type OpenDb } from "./databases.ts"

const MINUTE = 60 * 1000

async function setUp(open: OpenDb) {
  const db = await open()
  await createAuthTables(db)
  const clock = { time: Date.parse("2026-01-01T00:00:00Z") }
  const now = () => new Date(clock.time)
  const auth = createAuth(db, { now })
  const { user } = await auth.join({ code: (await auth.createSetupCode())!, email: "ann@example.com", name: "Ann", password: "correct horse" })
  return { db, auth, now, clock, user }
}

describeEachDb("preview keys", (open) => {
  test("a key says who made it, for an hour", async () => {
    const { auth, clock, user } = await setUp(open)
    const key = await auth.createPreviewKey(user.id)
    expect(key).toMatch(/^powcket_preview_[\w-]+\.[\w-]{43}$/)
    expect(await auth.accessForToken(key)).toEqual({ kind: "preview", id: user.id })
    clock.time += 59 * MINUTE
    expect(await auth.accessForToken(key)).toEqual({ kind: "preview", id: user.id })
    clock.time += 2 * MINUTE
    expect(await auth.accessForToken(key)).toBeNull()
  })

  test("a key that was changed or made up is refused", async () => {
    const { db, auth, user, clock } = await setUp(open)
    const key = await auth.createPreviewKey(user.id)
    const [start, signature] = key.split(".") as [string, string]
    const longer = Buffer.from(JSON.stringify({ u: user.id, e: clock.time + 1e9 })).toString("base64url")
    const letter = signature[0] === "A" ? "B" : "A"
    for (const wrong of [
      `powcket_preview_${longer}.${signature}`,
      `${start}.${letter}${signature.slice(1)}`,
      `${start}.`,
      start,
      `${key}.x`,
      "powcket_preview_",
      "powcket_preview_x.y",
      key.replace("powcket_preview_", "powcket_"),
    ])
      expect([wrong, await auth.accessForToken(wrong)]).toEqual([wrong, null])
    await db.kysely.updateTable(SETTINGS).set({ value: JSON.stringify("another secret") }).where("key", "=", "previewSecret").execute()
    expect(await auth.accessForToken(key)).toBeNull()
  })

  test("a key ends with the account that made it", async () => {
    const { auth, user } = await setUp(open)
    const second = await auth.join({ code: (await auth.createInvite("owner")).code, email: "bob@example.com", name: "Bob", password: "correct horse" })
    const key = await auth.createPreviewKey(second.user.id)
    await auth.removeUser(second.user.id)
    expect(await auth.accessForToken(key)).toBeNull()
    expect(await auth.accessForToken(await auth.createPreviewKey(user.id))).not.toBeNull()
  })

  test("copies of the server on one database accept each other's keys", async () => {
    const { db, now, user } = await setUp(open)
    const [one, two] = [createAuth(db, { now }), createAuth(db, { now })]
    const keys = await Promise.all([one.createPreviewKey(user.id), two.createPreviewKey(user.id)])
    expect(await two.accessForToken(keys[0])).not.toBeNull()
    expect(await one.accessForToken(keys[1])).not.toBeNull()
  })
})
