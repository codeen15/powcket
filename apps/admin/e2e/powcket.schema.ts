import { defineSchema } from "@powcket/schema"

// The schema the end-to-end tests run against. Every id is written out, so `powcket dev` never changes this file.
export const schema = defineSchema({
  collections: {
    news: {
      id: "c_news",
      icon: "newspaper",
      previewUrl: "/plain/{slug}",
      fields: {
        title: { id: "f_newstitle", type: "text", required: true },
        slug: { id: "f_newsslug", type: "slug", from: "title" },
        category: { id: "f_newscategory", type: "select", options: ["Announcements", "Releases", "Events"] },
        body: { id: "f_newsbody", type: "richtext" },
        cover: { id: "f_newscover", type: "media" },
      },
    },
    pages: {
      id: "c_pages",
      fields: {
        title: { id: "f_pagestitle", type: "text", required: true },
        body: { id: "f_pagesbody", type: "blocks", allow: ["hero", "richText", "latestNews"] },
      },
    },
    authors: {
      id: "c_authors",
      fields: {
        name: { id: "f_authorsname", type: "text", required: true },
      },
    },
  },
  singletons: {
    settings: {
      id: "s_settings",
      fields: {
        siteName: { id: "f_settingssitename", type: "text" },
      },
    },
  },
  blocks: {
    hero: {
      id: "b_hero",
      fields: {
        heading: { id: "f_heroheading", type: "text", required: true },
        image: { id: "f_heroimage", type: "media" },
      },
    },
    richText: {
      id: "b_richtext",
      fields: {
        text: { id: "f_richtexttext", type: "richtext" },
      },
    },
    latestNews: {
      id: "b_latestnews",
      fields: {
        count: { id: "f_latestnewscount", type: "number" },
      },
    },
  },
})

export type Schema = typeof schema
