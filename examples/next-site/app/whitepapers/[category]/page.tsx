import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { categories, categoryOf, categoryPath, WhitepaperList } from "../../../components/WhitepaperList.tsx"

type Props = { params: Promise<{ category: string; key?: string }> }

export const generateStaticParams = () => categories.map((option) => ({ category: categoryPath(option) }))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const category = categoryOf((await params).category)
  return category ? { title: `Whitepapers: ${category}` } : {}
}

export default async function WhitepapersInCategory({ params }: Props) {
  const { category, key } = await params
  const chosen = categoryOf(category)
  // Only a category the schema has. Anything else is not a page.
  if (!chosen) notFound()
  return <WhitepaperList category={chosen} previewKey={key} />
}
