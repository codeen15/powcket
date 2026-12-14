import { defineSchema } from "@powcket/schema"
import type { ComponentType } from "react"
import { expectTypeOf } from "vitest"
import { createClient } from "../src/index.ts"
import { Blocks, type BlockComponents } from "../src/react.ts"

const schema = defineSchema({
  collections: {
    posts: { fields: { title: { type: "text", required: true }, body: { type: "blocks", allow: ["hero", "quote"] } } },
  },
  blocks: {
    hero: { fields: { heading: { type: "text", required: true }, subtitle: { type: "text" } } },
    quote: { fields: { text: { type: "text", required: true } } },
  },
})
const cms = createClient<typeof schema>({ url: "http://localhost:4400" })

type Body = Awaited<ReturnType<typeof getEntry>>["body"]
async function getEntry() {
  return (await cms.posts.findOne())!
}
type Item<T extends string> = Extract<Body[number], { type: T }>

// A component takes the props of its block, and may ask for fewer of them.
function Hero(props: Pick<Item<"hero">, "heading">) {
  return props.heading
}
function Quote(props: Item<"quote">) {
  return props.text
}
function WrongHero(props: Item<"hero"> & { missing: number }) {
  return props.missing
}

export async function types() {
  const entry = (await cms.posts.findOne())!

  void Blocks({ value: entry.body, components: { hero: Hero, quote: Quote } })
  const optional = entry.body as Body | null | undefined
  void Blocks({ value: optional, components: { hero: Hero, quote: Quote } })
  void Blocks({ value: null as Body | null, components: { hero: Hero, quote: Quote } })
  void Blocks({ value: undefined as Body | undefined, components: { hero: Hero, quote: Quote } })

  // Each component receives the block it is chosen for.
  void Blocks({
    value: entry.body,
    components: {
      hero: (props) => {
        expectTypeOf(props.heading).toEqualTypeOf<string>()
        expectTypeOf(props.type).toEqualTypeOf<"hero">()
        return null
      },
      quote: (props) => {
        expectTypeOf(props.text).toEqualTypeOf<string>()
        return null
      },
    },
  })
  expectTypeOf<BlockComponents<typeof entry.body>["hero"]>().toEqualTypeOf<
    ComponentType<Extract<(typeof entry.body)[number], { type: "hero" }>>
  >()

  // @ts-expect-error quote has no component
  void Blocks({ value: entry.body, components: { hero: Hero } })
  // @ts-expect-error this component expects a field the hero block doesn't have
  void Blocks({ value: entry.body, components: { hero: WrongHero, quote: Quote } })
  // @ts-expect-error a block type the field doesn't allow
  void Blocks({ value: entry.body, components: { hero: Hero, quote: Quote, unused: Quote } })
}
