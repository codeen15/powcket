import { expect, test, vi } from "vitest"
import { createApp } from "../src/api/app.ts"
import { openApp, send, type Call } from "./access.ts"
import { describeEachDb, type OpenDb } from "./databases.ts"
import { blogSchema } from "./fixtures.ts"

async function setUp(open: OpenDb) {
  const opened = await openApp(await open(), blogSchema)
  const as = (call: Call) => (method: string, path: string, body?: unknown) => send(opened.app, method, path, { ...call, body })
  return { ...opened, as, editor: as({ cookie: opened.cookies.editor }) }
}

describeEachDb("releases api", (open) => {
  test("an editor makes a release, adds an entry, and publishes it", async () => {
    const { editor, as, tokens } = await setUp(open)
    const entry = (await editor("POST", "content/posts", { title: "Hi" })).body.data
    const made = await editor("POST", "releases", { name: "Spring" })
    expect(made).toMatchObject({ status: 201, body: { data: { name: "Spring", status: "open", list: [] } } })
    const { id } = made.body.data
    expect((await editor("PATCH", `releases/${id}`, { name: "Spring launch" })).body.data.name).toBe("Spring launch")
    const added = await editor("PUT", `releases/${id}/items`, { type: "posts", id: entry.id, action: "publish" })
    expect(added).toMatchObject({ status: 200, body: { data: { items: 1, list: [{ title: "Hi", addedBy: { name: "editor" } }] } } })
    expect((await editor("GET", "releases/entries/posts")).body.data).toMatchObject([{ entryId: entry.id, release: { id, name: "Spring launch" } }])
    await editor("PATCH", `content/posts/${entry.id}`, { title: "Hello" })
    expect(await editor("POST", `releases/${id}/publish`)).toMatchObject({
      status: 200, body: { data: { status: "published", publishedBy: { kind: "user", name: "editor" } } },
    })
    expect((await as({ token: tokens.read })("GET", "content/posts")).body.data).toMatchObject([{ id: entry.id, title: "Hello" }])
    expect((await editor("GET", "releases")).body.data).toMatchObject([{ id, status: "published", items: 1 }])
    expect(await editor("DELETE", `releases/${id}`)).toMatchObject({ status: 409, body: { error: { code: "conflict" } } })
  })

  test("a release that can't go out answers with its problems", async () => {
    const { editor } = await setUp(open)
    const entry = (await editor("POST", "content/posts", {})).body.data
    const { id } = (await editor("POST", "releases", { name: "Spring" })).body.data
    expect(await editor("POST", `releases/${id}/publish`)).toMatchObject({ status: 422, body: { error: { message: "Add an entry to this release first" } } })
    await editor("PUT", `releases/${id}/items`, { type: "posts", id: entry.id, action: "publish" })
    expect(await editor("POST", `releases/${id}/publish`)).toMatchObject({ status: 200, body: { data: { status: "failed", problems: [{ path: "title" }] } } })
    expect((await editor("DELETE", `releases/${id}/items/posts/${entry.id}`)).body.data.list).toEqual([])
    expect(await editor("DELETE", `releases/${id}`)).toMatchObject({ status: 200, body: { data: null } })
    expect((await editor("GET", `releases/${id}`)).status).toBe(404)
  })

  test("singletons are added and removed without an id", async () => {
    const { editor } = await setUp(open)
    await editor("PATCH", "singletons/siteSettings", { name: "Site" })
    const { id } = (await editor("POST", "releases", { name: "Spring" })).body.data
    expect((await editor("PUT", `releases/${id}/items`, { type: "siteSettings", action: "publish" })).body.data.list).toMatchObject([{ type: "siteSettings", entryId: null }])
    expect((await editor("DELETE", `releases/${id}/items/siteSettings`)).body.data.list).toEqual([])
  })

  test("publishing an entry in a release by API takes it out, and the answer doesn't change", async () => {
    const { editor, as, tokens } = await setUp(open)
    const script = as({ token: tokens.write })
    const [inside, outside] = [(await script("POST", "content/posts", { title: "In" })).body.data, (await script("POST", "content/posts", { title: "Out" })).body.data]
    const { id } = (await editor("POST", "releases", { name: "Spring" })).body.data
    await editor("PUT", `releases/${id}/items`, { type: "posts", id: inside.id, action: "publish" })
    const [first, second] = [await script("POST", `content/posts/${inside.id}/publish`), await script("POST", `content/posts/${outside.id}/publish`)]
    expect(first.status).toBe(200)
    expect(Object.keys(first.body)).toEqual(["data"])
    expect(Object.keys(first.body.data)).toEqual(Object.keys(second.body.data))
    expect((await editor("GET", "releases/entries/posts")).body.data).toEqual([])
  })

  test("a preview key can't read releases", async () => {
    const { as, preview } = await setUp(open)
    for (const path of ["releases", "releases/none", "releases/entries/posts"])
      expect(await as({ token: preview })("GET", path)).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } })
  })

  test("a read token can't, a drafts token can read, a write token can change", async () => {
    const { as, tokens } = await setUp(open)
    const [read, drafts, write] = [as({ token: tokens.read }), as({ token: tokens.drafts }), as({ token: tokens.write })]
    expect((await read("GET", "releases")).status).toBe(403)
    expect((await drafts("GET", "releases")).status).toBe(200)
    expect((await drafts("POST", "releases", { name: "Spring" })).status).toBe(403)
    expect((await write("POST", "releases", { name: "Spring" })).status).toBe(201)
  })

  test("scheduling tells the scheduler", async () => {
    const { options, cookies } = await setUp(open)
    const onScheduleChange = vi.fn()
    const app = createApp({ ...options, onScheduleChange })
    const editor = (method: string, path: string, body?: unknown) => send(app, method, path, { cookie: cookies.editor, body })
    const entry = (await editor("POST", "content/posts", { title: "Hi" })).body.data
    const { id } = (await editor("POST", "releases", { name: "Spring" })).body.data
    await editor("PUT", `releases/${id}/items`, { type: "posts", id: entry.id, action: "publish" })
    expect((await editor("POST", `releases/${id}/schedule`, { at: "soon" })).status).toBe(422)
    expect(onScheduleChange).not.toHaveBeenCalled()
    expect((await editor("POST", `releases/${id}/schedule`, { at: "2999-01-01T09:00:00+08:00" })).body.data).toMatchObject({
      status: "scheduled", publishAt: "2999-01-01T01:00:00.000Z", scheduledBy: { name: "editor" },
    })
    expect(onScheduleChange).toHaveBeenCalledTimes(1)
    expect((await editor("POST", `releases/${id}/unschedule`)).body.data.status).toBe("open")
  })
})
