import { expect, test } from "vitest"
import { createLimiter } from "../src/auth/limiter.ts"
import { can, type Access, type Permission } from "../src/auth/permissions.ts"
import {
  hashPassword,
  hashSecret,
  newCode,
  newSessionId,
  newToken,
  normalizeCode,
  verifyPassword,
} from "../src/auth/secrets.ts"

test("tokens and codes have the documented form and don't repeat", () => {
  expect(newToken()).toMatch(/^powcket_[A-Za-z0-9_-]{43}$/)
  expect(newSessionId()).toMatch(/^[A-Za-z0-9_-]{43}$/)
  const codes = Array.from({ length: 200 }, newCode)
  for (const code of codes) expect(code).toMatch(/^([A-HJKMNP-TV-Z0-9]{5}-){3}[A-HJKMNP-TV-Z0-9]{5}$/)
  for (const make of [newToken, newSessionId, newCode]) expect(new Set(Array.from({ length: 200 }, make)).size).toBe(200)
  expect(new Set(codes.join("").replaceAll("-", "")).size).toBe(32) // every character is used
})

test("a code typed in lowercase, with or without dashes, is the same code", () => {
  const code = "ABCDE-FGHJK-MNPQR-STVWX"
  for (const typed of [code, code.toLowerCase(), code.replaceAll("-", ""), ` ${code.replaceAll("-", " ")}\n`])
    expect(normalizeCode(typed)).toBe("ABCDEFGHJKMNPQRSTVWX")
})

test("secrets are stored as SHA-256", () => {
  expect(hashSecret("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
})

test("a password verifies, a wrong one doesn't, and equal passwords hash differently", async () => {
  const [one, two] = await Promise.all([hashPassword("correct horse"), hashPassword("correct horse")])
  expect(one).toMatch(/^scrypt\$14\$8\$5\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/)
  expect(one).not.toBe(two)
  expect(await verifyPassword("correct horse", one)).toBe(true)
  expect(await verifyPassword("correct horse", two)).toBe(true)
  expect(await verifyPassword("correct horsf", one)).toBe(false)
  expect(await verifyPassword("", one)).toBe(false)
})

test("composed and decomposed accents are the same password", async () => {
  expect(await verifyPassword("café au lait", await hashPassword("café au lait"))).toBe(true)
})

test("a hash made with other parameters still verifies", async () => {
  // Made with node:crypto: scryptSync("correct horse", "0123456789abcdef", 32, { N: 1024, r: 4, p: 1 })
  const { scryptSync } = await import("node:crypto")
  const hash = scryptSync("correct horse", "0123456789abcdef", 32, { N: 1024, r: 4, p: 1 }).toString("base64url")
  const stored = `scrypt$10$4$1$${Buffer.from("0123456789abcdef").toString("base64url")}$${hash}`
  expect(await verifyPassword("correct horse", stored)).toBe(true)
  expect(await verifyPassword("wrong horse", stored)).toBe(false)
})

test("verifying without a stored hash still runs scrypt, and is false", async () => {
  const time = async (stored: string | undefined) => {
    const start = performance.now()
    expect(await verifyPassword("correct horse", stored)).toBe(false)
    return performance.now() - start
  }
  const stored = await hashPassword("another horse")
  await time(stored)
  const [known, unknown] = [await time(stored), await time(undefined)]
  expect(unknown).toBeGreaterThan(known / 4)
})

const all: Permission[] = ["read", "drafts", "write", "account", "manage"]
test.each<[string, Access, Permission[]]>([
  ["a read token", { kind: "token", id: "1", scope: "read" }, ["read"]],
  ["a drafts token", { kind: "token", id: "1", scope: "drafts" }, ["read", "drafts"]],
  ["a write token", { kind: "token", id: "1", scope: "write" }, ["read", "drafts", "write"]],
  ["an editor", { kind: "user", id: "1", role: "editor" }, ["read", "drafts", "write", "account"]],
  ["an owner", { kind: "user", id: "1", role: "owner" }, ["read", "drafts", "write", "account", "manage"]],
])("%s can do exactly what the table says", (_name, access, allowed) => {
  expect(all.filter((permission) => can(access, permission))).toEqual(allowed)
})

test("the limiter refuses after the limit, and allows again after the window", () => {
  let now = 0
  const limiter = createLimiter({ windowMs: 1000, now: () => now })
  expect([limiter.take("a", 2), limiter.take("a", 2), limiter.take("a", 2)]).toEqual([true, true, false])
  expect(limiter.take("b", 2)).toBe(true)
  now = 999
  expect(limiter.take("a", 2)).toBe(false)
  now = 1000 // refused tries don't make the wait longer
  expect(limiter.take("a", 2)).toBe(true)
  limiter.take("a", 2)
  limiter.clear("a")
  expect(limiter.take("a", 2)).toBe(true)
})

test("a full limiter makes room only from windows that have ended", () => {
  let now = 0
  const limiter = createLimiter({ windowMs: 1000, maxKeys: 2, now: () => now })
  expect([limiter.take("a", 1), limiter.take("b", 1)]).toEqual([true, true])
  // Full of running windows: a new key is refused, so filling the limiter can't reset anyone's count.
  expect(limiter.take("c", 1)).toBe(false)
  expect([limiter.take("a", 1), limiter.take("b", 1)]).toEqual([false, false])
  now = 500
  expect(limiter.take("c", 1)).toBe(false)
  now = 1000 // a and b have ended
  expect([limiter.take("c", 1), limiter.take("d", 1)]).toEqual([true, true])
  expect(limiter.take("e", 1)).toBe(false)
})
