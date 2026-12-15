import { defineSchema } from "@powcket/schema"

export const schema = defineSchema({
  collections: {
    news: {
      id: "c_k3n8wq",
      previewUrl: "/news/{slug}",
      fields: {
        title: { id: "f_t2m9xa", type: "text", required: true },
        slug: { id: "f_s7d1pe", type: "slug", from: "title" },
        date: { id: "f_d4q6rn", type: "date" },
        summary: { id: "f_u8v2kc", type: "text" },
        cover: { id: "f_c5h0zb", type: "media" },
        body: { id: "f_b9w3lm", type: "richtext" },
        oldAddress: { id: "f_o1j7ty", type: "text" },
      },
    },
    pages: {
      id: "c_p6r2vd",
      previewUrl: "/{slug}",
      fields: {
        title: { id: "f_g3k8sw", type: "text", required: true },
        slug: { id: "f_l0z5qh", type: "slug", from: "title" },
        summary: { id: "f_m2x7cu", type: "text" },
        body: { id: "f_n4a9ej", type: "blocks", allow: ["hero", "richText", "latestNews", "callToAction"] },
      },
    },
  },
  singletons: {
    home: {
      id: "s_h8f1ko",
      previewUrl: "/",
      fields: {
        heading: { id: "f_e6t4ri", type: "text", required: true },
        intro: { id: "f_i3y0vb", type: "text" },
        image: { id: "f_q7p2gn", type: "media" },
        featured: { id: "f_w5c8ld", type: "relation", to: "news", many: true },
      },
    },
  },
  blocks: {
    hero: {
      id: "b_a1v6xs",
      fields: {
        heading: { id: "f_h9r3mt", type: "text", required: true },
        text: { id: "f_x4n7pc", type: "text" },
        image: { id: "f_j2b5yo", type: "media" },
      },
    },
    richText: {
      id: "b_r8e2fz",
      fields: { body: { id: "f_y6k1wa", type: "richtext" } },
    },
    latestNews: {
      id: "b_z0g4uh",
      fields: { heading: { id: "f_v3s8ne", type: "text" } },
    },
    callToAction: {
      id: "b_f7m5qi",
      fields: {
        label: { id: "f_p0d9hr", type: "text", required: true },
        href: { id: "f_k1w6zs", type: "text" },
      },
    },
  },
})

export type Schema = typeof schema
