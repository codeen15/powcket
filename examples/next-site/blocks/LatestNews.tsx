import Link from "next/link"
import { cms, type Block } from "../lib/cms.ts"
import { formatDate } from "../lib/dates.ts"

/** Reads the newest news itself, so the home page shows them without anyone editing it. */
export async function LatestNews({ heading, limit }: Block<"latestNews">) {
  // The API takes 1 to 500. An editor's 0 or 2.5 shouldn't break the home page.
  const count = Math.min(Math.max(Math.floor(limit ?? 3), 1), 500)
  const news = await cms().news.find({ where: { slug: { isNull: false } }, orderBy: { publishedAt: "desc" }, limit: count })
  return (
    <section className="latest-news">
      <h2>{heading || "Latest news"}</h2>
      {news.length === 0 ? (
        <p>No news yet.</p>
      ) : (
        <ul>
          {news.map((item) => (
            <li key={item.id}>
              <Link href={`/news/${item.slug}`}>{item.title}</Link>
              {item.publishedAt && <time dateTime={item.publishedAt}>{formatDate(item.publishedAt)}</time>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
