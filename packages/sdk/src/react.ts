import { createElement, type ComponentType, type ReactNode } from "react"

/** One component per block type a field allows. A missing one is a type error. */
export type BlockComponents<V extends readonly { type: string }[]> = {
  [K in V[number]["type"]]: ComponentType<Extract<V[number], { type: K }>>
}

/**
 * Renders a blocks field with the website's own components, one per block type, in order.
 * Empty (null or undefined, as an optional or draft field can be) renders nothing. A block type
 * without a component is skipped, so a block added in the CMS doesn't break a live site, and it
 * warns outside production. It has no hooks, so it works in React Server Components.
 */
export function Blocks<V extends readonly { id: string; type: string }[]>(props: {
  value: V | null | undefined
  components: BlockComponents<V>
}): ReactNode {
  const { value, components } = props
  if (!value) return null
  const known = components as Record<string, ComponentType<any> | undefined>
  return value.map((item) => {
    const Component = Object.hasOwn(known, item.type) ? known[item.type] : undefined
    if (!Component) {
      if (process.env.NODE_ENV !== "production") console.warn(`<Blocks> has no component for the block type "${item.type}", so it was skipped.`)
      return null
    }
    return createElement(Component, { key: item.id, ...item })
  })
}
