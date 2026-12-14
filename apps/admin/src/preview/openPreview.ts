import { requestPreview } from "../api/preview.ts"
import type { Problem } from "./PreviewProblem.tsx"

/**
 * Opens an entry's page in a new tab, or says why not. Call it in the click itself: browsers refuse tabs that open
 * later. `entry` saves what is waiting and gives what to preview, or null for an entry that isn't saved.
 */
export async function openPreview(entry: () => Promise<{ type: string; id?: string } | null>): Promise<Problem | null> {
  const tab = window.open("", "_blank")
  if (!tab) return { needs: "tab" }
  tab.opener = null // the website can't reach the admin through it
  let problem: Problem
  try {
    const asked = await entry()
    const answer = asked ? await requestPreview(asked) : { needs: "entry" as const }
    if ("url" in answer) {
      tab.location.replace(answer.url)
      return null
    }
    problem = answer
  } catch (error) {
    problem = { failed: error instanceof Error ? error.message : "Something went wrong" }
  }
  tab.close()
  return problem
}
