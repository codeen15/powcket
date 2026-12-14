import type { Metadata } from "next"
import Link from "next/link"
import type { ReactNode } from "react"
import "./globals.css"

export const metadata: Metadata = {
  title: { default: "Harbour Works", template: "%s | Harbour Works" },
  description: "An example website that reads its content from powcket.",
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="site-name">
            Harbour Works
          </Link>
          <nav aria-label="Main">
            <Link href="/news">News</Link>
            <Link href="/whitepapers">Whitepapers</Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  )
}
