import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { cache } from "react"
import { cms } from "../../../lib/cms.ts"
import { read } from "../../../lib/content.ts"
import { formatDate } from "../../../lib/dates.ts"
import { RichText } from "../../../lib/RichText.tsx"

type Props = { params: Promise<{ slug: string; key?: string }> }

// The metadata and the page both need the article. This reads it once per request.
const article = cache((slug: string, key: string | undefined) =>
  read(key, (client) => client.news.findOne({ where: { slug }, include: { cover: true } })),
)

export async function generateStaticParams() {
  const news = await cms().news.find({ where: { slug: { isNull: false } }, limit: 500 })
  return news.map((item) => ({ slug: item.slug! }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, key } = await params
  const item = await article(slug, key)
  return item ? { title: item.title, description: item.summary ?? undefined } : {}
}

export default async function Article({ params }: Props) {
  const { slug, key } = await params
  const item = await article(slug, key)
  if (!item) notFound()
  return (
    <article className="article">
      <h1>{item.title}</h1>
      {item.publishedAt && <time dateTime={item.publishedAt}>{formatDate(item.publishedAt)}</time>}
      {item.summary && <p className="summary">{item.summary}</p>}
      {item.cover && <img src={item.cover.url} alt={item.cover.alt} />}
      <div className="prose">
        <RichText value={item.body} />
      </div>
    </article>
  )
}
