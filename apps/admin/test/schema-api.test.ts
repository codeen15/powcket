import { afterEach, expect, it, vi } from "vitest"
import {
  checkSchemaChange,
  getSchemaState,
  lockSchema,
  saveSchemaChange,
  schemaStateQuery,
  unlockSchema,
} from "../src/api/schema.ts"
import { ApiFailure } from "../src/api/client.ts"
import { mockFetch, schema } from "./fetch.ts"

afterEach(() => vi.unstubAllGlobals())

const plan = { changes: ["Add field posts.body"], losses: [], blocked: [], warnings: [] }
const bodyOf = (mock: ReturnType<typeof mockFetch>, call: number) => JSON.parse((mock.mock.calls[call]?.[1] as RequestInit).body as string)

it("reads the state the builder starts from, and always asks again", async () => {
  const state = { schema, revision: "r_abc123", mode: "dev", file: "powcket.schema.ts", lock: null }
  mockFetch({ "GET /api/schema/state": { data: state } })
  expect(await getSchemaState()).toEqual(state)
  expect(schemaStateQuery.queryKey).toEqual(["schema-state"])
  expect(schemaStateQuery.staleTime).toBe(0)
})

it("checks a change with the schema and its base", async () => {
  const mock = mockFetch({ "POST /api/schema/check": { data: plan } })
  expect(await checkSchemaChange(schema as never, "r_abc123")).toEqual(plan)
  expect(bodyOf(mock, 0)).toEqual({ schema, base: "r_abc123" })
})

it("saves with PUT and the confirmed losses", async () => {
  const mock = mockFetch({ "PUT /api/schema": { data: plan } })
  const input = { schema: schema as never, base: null, allowDestructive: true, losses: [{ path: "posts.body", message: "removed", entries: 3 }] }
  expect(await saveSchemaChange(input)).toEqual(plan)
  expect((mock.mock.calls[0]?.[1] as RequestInit).method).toBe("PUT")
  expect(bodyOf(mock, 0)).toEqual(input)
})

it("locks and unlocks", async () => {
  const unlocked = { locked: false, changedBy: { name: "Ada" }, changedAt: "2026-12-13T10:00:00.000Z" }
  mockFetch({
    "POST /api/schema/lock": { data: { locked: true, changedBy: null, changedAt: null } },
    "POST /api/schema/unlock": { data: unlocked },
  })
  expect((await lockSchema()).locked).toBe(true)
  expect(await unlockSchema()).toEqual(unlocked)
})

it("keeps the plan a refused save carries", async () => {
  mockFetch({ "PUT /api/schema": { status: 409, error: { code: "destructive", message: "Confirm the losses", plan } } })
  const failure = await saveSchemaChange({ schema: schema as never, base: null, allowDestructive: false, losses: [] }).catch((error) => error)
  expect(failure).toBeInstanceOf(ApiFailure)
  expect(failure).toMatchObject({ code: "destructive", status: 409, extra: { plan } })
})
