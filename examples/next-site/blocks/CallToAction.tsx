import type { Block } from "../lib/cms.ts"
import { isAllowedLink } from "@powcket/sdk/richtext"

export function CallToAction({ label, href }: Block<"callToAction">) {
  // Without an address it could lead to, the button is left out.
  if (!href || !isAllowedLink(href)) return null
  return (
    <p className="call-to-action">
      <a href={href}>{label}</a>
    </p>
  )
}
