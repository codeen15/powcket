import { defineSchema } from "@powcket/schema"

export const schema = defineSchema({
  collections: {
    news: {
      id: "c_z14rv4",
      previewUrl: "/news/{slug}",
      fields: {
        title: { id: "f_75rx6y", type: "text", required: true },
        slug: { id: "f_sps68l", type: "slug", from: "title" },
        summary: { id: "f_r00gcf", type: "text" },
        cover: { id: "f_okaai3", type: "media" },
        body: { id: "f_z86nj4", type: "richtext" },
      },
    },
    whitepapers: {
      id: "c_t1yhgt",
      previewUrl: "/whitepapers",
      fields: {
        title: { id: "f_bjz3e9", type: "text", required: true },
        slug: { id: "f_rqxo4p", type: "slug", from: "title" },
        summary: { id: "f_agsqze", type: "text" },
        file: { id: "f_ufg5p1", type: "media" },
        category: { id: "f_yzfz8g", type: "select", options: ["Research", "Guide", "Case study"] },
      },
    },
    pages: {
      id: "c_yi4u8q",
      previewUrl: "/",
      fields: {
        title: { id: "f_gb51rq", type: "text", required: true },
        slug: { id: "f_vgcvog", type: "slug", from: "title" },
        body: {
          id: "f_o943mk",
          type: "blocks",
          allow: ["hero", "richText", "latestNews", "callToAction"],
        },
      },
    },
  },
  blocks: {
    hero: {
      id: "b_qd7vpt",
      fields: {
        heading: { id: "f_dvqqra", type: "text", required: true },
        text: { id: "f_bcpkmw", type: "text" },
        image: { id: "f_04cozi", type: "media" },
      },
    },
    richText: {
      id: "b_3jd0y6",
      fields: {
        body: { id: "f_6vceng", type: "richtext" },
      },
    },
    latestNews: {
      id: "b_ocf1z4",
      fields: {
        heading: { id: "f_o9aick", type: "text" },
        limit: { id: "f_iuq6vo", type: "number" },
      },
    },
    callToAction: {
      id: "b_kqsm87",
      fields: {
        label: { id: "f_metaia", type: "text", required: true },
        href: { id: "f_6s0gfg", type: "text" },
      },
    },
  },
})

export type Schema = typeof schema
