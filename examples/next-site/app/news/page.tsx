import type { Metadata } from "next"
import Link from "next/link"
import { read } from "../../lib/content.ts"
import { formatDate } from "../../lib/dates.ts"

export const metadata: Metadata = { title: "News" }

export default async function NewsPage({ params }: { params?: Promise<{ key?: string }> }) {
  const key = (await params)?.key
  const news = await read(key, (cms) =>
    cms.news.find({
      where: { slug: { isNull: false } },
      orderBy: { publishedAt: "desc" },
      include: { cover: true },
      limit: 100,
    }),
  )
  return (
    <>
      <h1>News</h1>
      {news.length === 0 ? (
        <p className="empty">No news yet.</p>
      ) : (
        <ul className="cards">
          {news.map((item) => (
            <li key={item.id}>
              {item.cover && <img src={item.cover.url} alt={item.cover.alt} />}
              <h2>
                <Link href={`/news/${item.slug}`}>{item.title}</Link>
              </h2>
              {item.publishedAt && <time dateTime={item.publishedAt}>{formatDate(item.publishedAt)}</time>}
              {item.summary && <p>{item.summary}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
