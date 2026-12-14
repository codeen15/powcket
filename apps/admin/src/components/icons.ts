import type { Icon } from "@phosphor-icons/react"
import { BrowsersIcon } from "@phosphor-icons/react/dist/csr/Browsers"
import { NewspaperIcon } from "@phosphor-icons/react/dist/csr/Newspaper"
import { FolderIcon } from "@phosphor-icons/react/dist/csr/Folder"
import { FileTextIcon } from "@phosphor-icons/react/dist/csr/FileText"
import { UsersIcon } from "@phosphor-icons/react/dist/csr/Users"
import { UserIcon } from "@phosphor-icons/react/dist/csr/User"
import { GearSixIcon } from "@phosphor-icons/react/dist/csr/GearSix"
import { CubeIcon } from "@phosphor-icons/react/dist/csr/Cube"
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image"
import { ImagesIcon } from "@phosphor-icons/react/dist/csr/Images"
import { FlagBannerIcon } from "@phosphor-icons/react/dist/csr/FlagBanner"
import { LinkIcon } from "@phosphor-icons/react/dist/csr/Link"
import { ListBulletsIcon } from "@phosphor-icons/react/dist/csr/ListBullets"
import { ListChecksIcon } from "@phosphor-icons/react/dist/csr/ListChecks"
import { ListNumbersIcon } from "@phosphor-icons/react/dist/csr/ListNumbers"
import { QuotesIcon } from "@phosphor-icons/react/dist/csr/Quotes"
import { ShapesIcon } from "@phosphor-icons/react/dist/csr/Shapes"
import { SlidersHorizontalIcon } from "@phosphor-icons/react/dist/csr/SlidersHorizontal"
import { FileCodeIcon } from "@phosphor-icons/react/dist/csr/FileCode"
import { CalendarBlankIcon } from "@phosphor-icons/react/dist/csr/CalendarBlank"
import { TextAlignLeftIcon } from "@phosphor-icons/react/dist/csr/TextAlignLeft"
import { TextHTwoIcon } from "@phosphor-icons/react/dist/csr/TextHTwo"
import { CursorClickIcon } from "@phosphor-icons/react/dist/csr/CursorClick"
import { LightningIcon } from "@phosphor-icons/react/dist/csr/Lightning"

/**
 * The icons the defaults and the mockup use, each imported on its own so they stay in the main bundle
 * without the rest of the set. Names are Phosphor's, in kebab-case.
 */
export const commonIcons: Readonly<Record<string, Icon>> = {
  "browsers": BrowsersIcon,
  "newspaper": NewspaperIcon,
  "folder": FolderIcon,
  "file-text": FileTextIcon,
  "users": UsersIcon,
  "user": UserIcon,
  "gear-six": GearSixIcon,
  "cube": CubeIcon,
  "image": ImageIcon,
  "images": ImagesIcon,
  "flag-banner": FlagBannerIcon,
  "link": LinkIcon,
  "list-bullets": ListBulletsIcon,
  "list-checks": ListChecksIcon,
  "list-numbers": ListNumbersIcon,
  "quotes": QuotesIcon,
  "shapes": ShapesIcon,
  "sliders-horizontal": SlidersHorizontalIcon,
  "file-code": FileCodeIcon,
  "calendar-blank": CalendarBlankIcon,
  "text-align-left": TextAlignLeftIcon,
  "text-h-two": TextHTwoIcon,
  "cursor-click": CursorClickIcon,
  "lightning": LightningIcon,
}

const full = new Map<string, Promise<Icon | null>>()

/** The whole set, one chunk fetched on first use and shared by every lookup. A failed fetch is not kept, so asking again retries. */
let fullSet: Promise<Record<string, unknown>> | undefined
function loadSet(): Promise<Record<string, unknown>> {
  fullSet ??= import("@phosphor-icons/react").then(
    (set) => set as unknown as Record<string, unknown>,
    (error: unknown) => {
      fullSet = undefined
      throw error
    },
  )
  return fullSet
}

/** "flag-banner" is exported as FlagBannerIcon. */
const exportName = (name: string) => `${name.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("")}Icon`

/** "FlagBannerIcon" is "flag-banner". */
const iconName = (exported: string) =>
  exported
    .slice(0, -"Icon".length)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()

/**
 * Any other icon comes from the full set, which is a separate chunk fetched on first use. Resolves to null for a
 * name the set does not have. The answer is kept, so each name is looked up once. A failed fetch is not kept, so
 * asking again retries.
 */
export function loadIcon(name: string): Promise<Icon | null> {
  let found = full.get(name)
  if (!found) {
    found = loadSet().then(
      (set) => (set[exportName(name)] as Icon | undefined) ?? null,
      (error: unknown) => {
        full.delete(name)
        throw error
      },
    )
    full.set(name, found)
  }
  return found
}

/**
 * The name of every icon in the full set, sorted, for the icon picker. The set also exports other things, and the
 * older names without "Icon" next to each new one, so only the `…Icon` exports that are components and that
 * `loadIcon` can find again by their name count.
 */
export async function loadIconNames(): Promise<string[]> {
  const set = await loadSet()
  const names = new Set<string>()
  for (const [key, value] of Object.entries(set)) {
    if (key.length <= "Icon".length || !key.endsWith("Icon")) continue
    if (value === null || (typeof value !== "object" && typeof value !== "function")) continue
    const name = iconName(key)
    if (exportName(name) === key) names.add(name)
  }
  return [...names].sort()
}
