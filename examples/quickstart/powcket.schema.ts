import { defineSchema } from "@powcket/schema"

export const schema = defineSchema({
  collections: {
    authors: {
      id: "c_authors",
      fields: {
        name: { id: "f_name", type: "text", required: true },
      },
      icon: "users",
    },
    posts: {
      id: "c_posts",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        slug: { id: "f_slug", type: "slug", from: "title" },
        author: { id: "f_author", type: "relation", to: "authors" },
      },
      icon: "newspaper",
    },
    pages: {
      id: "c_pages",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        body: { id: "f_body", type: "blocks", allow: ["hero", "quote"] },
      },
    },
  },
  blocks: {
    hero: {
      id: "b_hero",
      fields: {
        heading: { id: "f_heading", type: "text", required: true },
      },
    },
    quote: {
      id: "b_quote",
      fields: {
        text: { id: "f_text", type: "text", required: true },
        author: { id: "f_author", type: "relation", to: "authors" },
      },
    },
  },
})

export type Schema = typeof schema
