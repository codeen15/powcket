import type { Icon } from "@phosphor-icons/react"
import { useEffect, useState } from "react"
import { commonIcons, loadIcon } from "./icons.ts"

export type EntityKind = "collection" | "singleton" | "block" | "group"

/** The icon each kind of type, and a menu group, has until the schema gives it one. */
export const kindIcons: Readonly<Record<EntityKind, string>> = { collection: "browsers", singleton: "gear-six", block: "cube", group: "folder" }

// Phosphor's names: lowercase words joined by hyphens. Anything else cannot be an icon, so it is not looked up.
const isName = (name: string) => /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)

/** The icon a schema gives an entity. The kind's default shows for no name, an unknown name and while a less common icon loads. */
export function EntityIcon({
  name,
  kind,
  filled = false,
  className = "size-4 shrink-0",
}: {
  name?: string
  kind: EntityKind
  filled?: boolean
  className?: string
}) {
  const wanted = name !== undefined && isName(name) ? name : undefined
  const common = wanted === undefined ? undefined : commonIcons[wanted]
  const [loaded, setLoaded] = useState<{ name: string; icon: Icon } | null>(null)

  useEffect(() => {
    if (wanted === undefined || common) return
    let current = true
    void loadIcon(wanted).then((icon) => {
      if (current && icon) setLoaded({ name: wanted, icon })
    })
    return () => {
      current = false
    }
  }, [wanted, common])

  const fallback = kindIcons[kind]
  const shown = common ? { name: wanted as string, icon: common } : loaded && loaded.name === wanted ? loaded : null
  const id = shown?.name ?? fallback
  const Glyph = shown?.icon ?? (commonIcons[fallback] as Icon)
  return <Glyph data-icon={id} aria-hidden="true" weight={filled ? "fill" : "regular"} className={className} />
}
