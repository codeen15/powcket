// The powcket mark, from docs/brand/icon-cobalt.svg. It takes the --mark colour: cobalt in light, white in dark.
const BODY =
  "M24 16C24 7.163 31.163 0 40 0H75C99.853 0 120 20.147 120 45C120 69.853 99.853 90 75 90H54C49.582 90 46 " +
  "93.582 46 98V102H24V16ZM76 29C67.163 29 60 36.163 60 45C60 53.837 67.163 61 76 61C84.837 61 92 53.837 92 " +
  "45C92 36.163 84.837 29 76 29Z"

/** The mark on its own, decorative: the wordmark beside it carries the name. */
export function Mark({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 128 128" className={`shrink-0 text-mark ${className}`}>
      <path fill="currentColor" fillRule="evenodd" clipRule="evenodd" d={BODY} />
      <rect x="24" y="108" width="40" height="14" rx="7" fill="currentColor" />
    </svg>
  )
}
