import type { Metadata } from "next"
import Link from "next/link"
import { read } from "../../lib/content.ts"
import { schema } from "../../powcket.schema.ts"

export const metadata: Metadata = { title: "Whitepapers" }

const categories = schema.collections.whitepapers.fields.category.options

type Props = { params?: Promise<{ key?: string }>; searchParams: Promise<{ category?: string | string[] }> }

export default async function WhitepapersPage({ params, searchParams }: Props) {
  const key = (await params)?.key
  const { category } = await searchParams
  // Only a category the schema has. Anything else in the address shows them all.
  const chosen = categories.find((option) => option === category)
  const papers = await read(key, (cms) =>
    cms.whitepapers.find({
      ...(chosen && { where: { category: chosen } }),
      orderBy: { publishedAt: "desc" },
      include: { file: true },
      limit: 100,
    }),
  )
  return (
    <>
      <h1>Whitepapers</h1>
      <nav className="filters" aria-label="Categories">
        <Link href="/whitepapers" aria-current={chosen ? undefined : "page"}>
          All
        </Link>
        {categories.map((option) => (
          <Link
            key={option}
            href={`/whitepapers?category=${encodeURIComponent(option)}`}
            aria-current={option === chosen ? "page" : undefined}
          >
            {option}
          </Link>
        ))}
      </nav>
      {papers.length === 0 ? (
        <p className="empty">No whitepapers {chosen ? "in this category " : ""}yet.</p>
      ) : (
        <ul className="cards">
          {papers.map((paper) => (
            <li key={paper.id}>
              <h2>{paper.title}</h2>
              {paper.category && <p className="category">{paper.category}</p>}
              {paper.summary && <p>{paper.summary}</p>}
              {paper.file && (
                <a href={paper.file.url}>
                  Download ({Math.max(1, Math.round(paper.file.size / 1024))} KB)
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
