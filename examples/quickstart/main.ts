import { createClient } from "@powcket/sdk"
import { startServer } from "powcket"
import { schema, type Schema } from "./powcket.schema.ts"

export async function run({ url, token }: { url: string; token: string }) {
  const cms = createClient<Schema>({ url, token })

  // New entries are drafts. They only show up on the site once published.
  const ann = await cms.authors.create({ name: "Ann" })
  await cms.authors.publish(ann.id)
  for (const title of ["Our spring menu", "A new branch"]) {
    const post = await cms.posts.create({ title, author: ann.id })
    await cms.posts.publish(post.id)
  }
  const page = await cms.pages.create({
    title: "Home",
    body: [
      { type: "hero", heading: "Welcome to our bakery" },
      { type: "quote", text: "Best bread in town", author: ann.id },
    ],
  })
  await cms.pages.publish(page.id)

  // Everything below is typed from powcket.schema.ts, including the author that `include` adds.
  const posts = await cms.posts.find({
    where: { author: ann.id },
    include: { author: true },
    orderBy: { title: "asc" },
  })
  const home = await cms.pages.findOne({ where: { id: page.id }, include: { body: true } })

  return {
    posts: posts.length,
    pageBlocks: home?.body.map((block) => block.type) ?? [],
    firstAuthor: posts[0]?.author?.name,
  }
}

if (import.meta.main) {
  const server = await startServer({ schema, databaseUrl: process.env.DATABASE_URL || ":memory:", port: 0 })
  const { token, secret } = await server.auth.createToken({ name: "quickstart", scope: "write" })
  try {
    console.log(await run({ url: server.url, token: secret }))
  } finally {
    await server.auth.removeToken(token.id)
    await server.close()
  }
}
