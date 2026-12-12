import { defineSchema } from "@powcket/schema"
import { parseSchema } from "@powcket/schema/validate"

export const blogSchema = defineSchema({
  collections: {
    companies: { id: "c_companies", fields: { name: { id: "f_name", type: "text" } } },
    authors: {
      id: "c_authors",
      fields: {
        name: { id: "f_name", type: "text", required: true },
        company: { id: "f_company", type: "relation", to: "companies" },
        favourites: { id: "f_favs", type: "relation", to: "posts", many: true },
      },
    },
    tags: { id: "c_tags", fields: { name: { id: "f_name", type: "text", unique: true } } },
    posts: {
      id: "c_posts",
      fields: {
        title: { id: "f_title", type: "text", required: true },
        slug: { id: "f_slug", type: "slug", from: "title" },
        kind: { id: "f_kind", type: "select", options: ["news", "guide"] },
        rating: { id: "f_rating", type: "number" },
        featured: { id: "f_featured", type: "boolean" },
        day: { id: "f_day", type: "date" },
        text: { id: "f_text", type: "richtext" },
        extra: { id: "f_extra", type: "json" },
        cover: { id: "f_cover", type: "media" },
        author: { id: "f_author", type: "relation", to: "authors" },
        tags: { id: "f_tags", type: "relation", to: "tags", many: true },
      },
    },
    pages: {
      id: "c_pages",
      fields: {
        title: { id: "f_title", type: "text" },
        body: { id: "f_body", type: "blocks", allow: ["hero", "quote"] },
      },
    },
  },
  singletons: {
    siteSettings: {
      id: "s_site",
      fields: {
        name: { id: "f_name", type: "text", required: true },
        home: { id: "f_home", type: "relation", to: "pages" },
      },
    },
  },
  blocks: {
    hero: {
      id: "b_hero",
      fields: {
        heading: { id: "f_head", type: "text", required: true },
        image: { id: "f_image", type: "media" },
      },
    },
    quote: {
      id: "b_quote",
      fields: {
        text: { id: "f_text", type: "text" },
        by: { id: "f_by", type: "relation", to: "authors" },
        related: { id: "f_related", type: "relation", to: "posts", many: true },
      },
    },
  },
})

export const blog = parseSchema(blogSchema)
