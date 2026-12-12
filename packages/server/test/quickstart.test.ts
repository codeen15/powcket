import { serve } from "@hono/node-server"
import { expect, test } from "vitest"
import { run } from "../../../examples/quickstart/main.ts"
import { schema } from "../../../examples/quickstart/powcket.schema.ts"
import { openContentApp } from "./access.ts"
import { describeEachDb } from "./databases.ts"

describeEachDb("quickstart", (open) => {
  test("creates, publishes and queries posts and a page, and can run again", async () => {
    const db = await open()
    const { app, tokens } = await openContentApp(db, schema)
    const { server, port } = await new Promise<{ server: ReturnType<typeof serve>; port: number }>((resolve) => {
      const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, ({ port }) => resolve({ server, port }))
    })
    const expected = { posts: 2, pageBlocks: ["hero", "quote"], firstAuthor: "Ann" }
    expect(await run({ url: `http://127.0.0.1:${port}`, token: tokens.write })).toEqual(expected)
    expect(await run({ url: `http://127.0.0.1:${port}`, token: tokens.write })).toEqual(expected)
    await new Promise((resolve) => server.close(resolve))
  })
})
