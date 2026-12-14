import Link from "next/link"
import { read } from "../lib/content.ts"
import { schema } from "../powcket.schema.ts"

export const categories = schema.collections.whitepapers.fields.category.options
export type Category = (typeof categories)[number]

/** A category as it is written in an address: "Case study" is "case-study". */
export const categoryPath = (category: Category): string => category.toLowerCase().replaceAll(" ", "-")

/** The category an address segment stands for, or undefined if the schema has none. */
export const categoryOf = (segment: string): Category | undefined => categories.find((option) => categoryPath(option) === segment)

/** The whitepapers, all or of one category, with links to the categories. */
export async function WhitepaperList({ category, previewKey }: { category?: Category; previewKey?: string | undefined }) {
  const papers = await read(previewKey, (cms) =>
    cms.whitepapers.find({
      ...(category && { where: { category } }),
      orderBy: { publishedAt: "desc" },
      include: { file: true },
      limit: 100,
    }),
  )
  return (
    <>
      <h1>Whitepapers</h1>
      <nav className="filters" aria-label="Categories">
        <Link href="/whitepapers" aria-current={category ? undefined : "page"}>
          All
        </Link>
        {categories.map((option) => (
          <Link
            key={option}
            href={`/whitepapers/${categoryPath(option)}`}
            aria-current={option === category ? "page" : undefined}
          >
            {option}
          </Link>
        ))}
      </nav>
      {papers.length === 0 ? (
        <p className="empty">No whitepapers {category ? "in this category " : ""}yet.</p>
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
