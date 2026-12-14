import type { Block } from "../lib/cms.ts"

export function Hero({ heading, text, image }: Block<"hero">) {
  return (
    <section className="hero">
      <div>
        <h1>{heading}</h1>
        {text && <p>{text}</p>}
      </div>
      {image && <img src={image.url} alt={image.alt} width={image.width ?? undefined} height={image.height ?? undefined} />}
    </section>
  )
}
