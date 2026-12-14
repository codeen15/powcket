/** A place in a file. Lines and columns start at 1. `file` has / on every system. */
export type Place = { file: string; line: number; column: number }
/** A mistake, or something to look at, in a file of the website. */
export type Problem = Place & { message: string }

/** Everything that is wrong with a website, not only the first mistake. */
export class SiteError extends Error {
  readonly problems: Problem[]

  constructor(problems: Problem[]) {
    const sorted = sortProblems(problems)
    super(sorted.map(formatProblem).join("\n"))
    this.name = "SiteError"
    this.problems = sorted
  }
}

export const formatProblem = ({ file, line, column, message }: Problem): string => `${file}:${line}:${column}  ${message}`

export function sortProblems(problems: readonly Problem[]): Problem[] {
  return problems.toSorted((a, b) => (a.file === b.file ? a.line - b.line || a.column - b.column : a.file < b.file ? -1 : 1))
}

/** Says what someone probably meant, or nothing if no name comes close. */
export function didYouMean(wrong: string, names: Iterable<string>, show = (name: string) => `"${name}"`): string {
  let best: string | undefined
  let least = 3 // further than 2 edits is another word
  for (const name of names) {
    const edits = distance(wrong.toLowerCase(), name.toLowerCase())
    if (edits < least && edits < Math.max(wrong.length, name.length)) [best, least] = [name, edits]
  }
  return best === undefined ? "" : ` Did you mean ${show(best)}?`
}

/** How many letters have to be added, removed, replaced or swapped with the next one. */
function distance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, n) => n)]
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      let least = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + (same ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) least = Math.min(least, rows[i - 2]![j - 2]! + 1)
      row.push(least)
    }
    rows.push(row)
  }
  return rows[a.length]![b.length]!
}
