import { createServer, type AddressInfo } from "node:net"
import { sql } from "kysely"
import { expect, test, vi } from "vitest"
import { openDatabase } from "../src/db/open.ts"

test("losing the Postgres connection during a query fails that query, not the process", async () => {
  // A minimal Postgres: it accepts any login, then drops the connection at the first query.
  const ready = Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49])
  const server = createServer((socket) => {
    socket.on("error", () => {})
    socket.once("data", () => {
      socket.write(ready)
      socket.once("data", () => socket.destroy())
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const uncaught = vi.fn()
  process.on("uncaughtException", uncaught)
  const log = vi.spyOn(console, "error").mockImplementation(() => {})

  const db = openDatabase(`postgres://u:p@127.0.0.1:${(server.address() as AddressInfo).port}/x`)
  await expect(sql`select 1`.execute(db.kysely)).rejects.toThrow()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(uncaught).not.toHaveBeenCalled()

  process.off("uncaughtException", uncaught)
  log.mockRestore()
  await db.close()
  await new Promise((resolve) => server.close(resolve))
})
