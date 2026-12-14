import type { Metadata } from "next"
import type { ReactNode } from "react"
import { PreviewListener } from "../../../components/PreviewListener.tsx"

// Drafts, so these pages are made for each request, and search engines skip them.
export const dynamic = "force-dynamic"
export const metadata: Metadata = { robots: { index: false, follow: false } }

/** The pages under /preview/[key] are the website's own pages, with the draft content that the key allows. */
export default function PreviewLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PreviewListener />
      {children}
    </>
  )
}
