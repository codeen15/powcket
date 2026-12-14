import type { Metadata } from "next"
import { WhitepaperList } from "../../components/WhitepaperList.tsx"

export const metadata: Metadata = { title: "Whitepapers" }

// Built once and refreshed by powcket's webhooks, like /whitepapers/[category].
export default async function WhitepapersPage({ params }: { params?: Promise<{ key?: string }> }) {
  return <WhitepaperList previewKey={(await params)?.key} />
}
