import { previewKey } from "@powcket/sdk/preview"
import { NextResponse, type NextRequest } from "next/server"

/**
 * Pages are built once and refreshed by webhooks, so they can't also read drafts. A request with powcket's preview
 * key goes to the same page under /preview/<key>, which is made for each request and never kept. The address in the
 * browser stays the same.
 */
export function proxy(request: NextRequest) {
  const key = previewKey(request.nextUrl.searchParams)
  if (!key) return NextResponse.next()
  const target = request.nextUrl.clone()
  target.searchParams.delete("powcket-preview")
  target.pathname = `/preview/${encodeURIComponent(key)}${target.pathname === "/" ? "" : target.pathname}`
  return NextResponse.rewrite(target)
}

export const config = {
  matcher: [{ source: "/((?!api/|_next/).*)", has: [{ type: "query", key: "powcket-preview" }] }],
}
