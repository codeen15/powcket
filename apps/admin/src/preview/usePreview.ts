import { useEffect, useRef, useState } from "react"
import { requestPreview } from "../api/preview.ts"
import type { Problem } from "./PreviewProblem.tsx"

// Keys work for an hour. Asking a little earlier keeps the links of an open preview working.
const RENEW_MS = 45 * 60 * 1000
const CHECK_MS = 60 * 1000
/** The server puts the key here (packages/server/src/preview.ts). */
const PARAMETER = "powcket-preview"

export type Preview =
  | { kind: "loading" }
  /** `src` is what the frame opened with and `url` has the newest key. A new `count` means a new frame. */
  | { kind: "shown"; src: string; count: number; url: string }
  | { kind: "problem"; problem: Problem }

/** What the frame holds and what its page told us. */
type Frame = {
  address: string
  origin: string
  key: string | null
  /** Whether the page reacts to our messages. */
  listening: boolean
  /** Whether the page that is loading now said that it listens. */
  expected: boolean
  /** Messages since the page last said that it listens. */
  sent: number
}

/**
 * Where the website shows an entry, kept up to date with each saved `version`. A page that uses `onPreviewChange` is
 * told about a save and keeps its place. For any other page the frame is made again, which, unlike a new address in
 * the same frame, adds nothing to the browser's history.
 */
export function usePreview({ type, id, version }: { type: string; id: string | undefined; version: number }) {
  const [preview, setPreview] = useState<Preview>({ kind: "loading" })
  const [heard, setHeard] = useState(false)
  const element = useRef<HTMLIFrameElement>(null)
  const r = useRef({ turn: 0, asking: false, answeredAt: 0, count: 0, stopped: false, frame: null as Frame | null }).current

  function tell(frame: Frame) {
    frame.sent++
    element.current?.contentWindow?.postMessage({ type: "powcket:changed", key: frame.key }, frame.origin)
  }

  function fail(problem: Problem) {
    r.frame = null
    setPreview({ kind: "problem", problem })
  }

  /** `renew` only gets a new key. `reload` makes the frame again in any case. */
  async function ask(why: "change" | "renew" | "reload") {
    if (why === "change" && r.stopped) return
    r.stopped = false
    const turn = ++r.turn
    r.asking = true
    try {
      const answer = await requestPreview(id === undefined ? { type } : { type, id })
      if (turn !== r.turn) return
      r.answeredAt = Date.now()
      if (!("url" in answer)) {
        if (why !== "renew") fail(answer)
        return
      }
      const url = new URL(answer.url)
      const key = url.searchParams.get(PARAMETER)
      url.searchParams.delete(PARAMETER)
      const address = url.href
      const { frame } = r
      if (why === "renew" || (why === "change" && frame?.listening && frame.address === address)) {
        setPreview((now) => (now.kind === "shown" ? { ...now, url: answer.url } : now))
        if (!frame) return
        frame.key = key
        if (why === "change") tell(frame)
        return
      }
      r.frame = { address, origin: url.origin, key, listening: false, expected: false, sent: 0 }
      setPreview({ kind: "shown", src: answer.url, count: ++r.count, url: answer.url })
    } catch (error) {
      // A new key can wait: the next check asks again.
      if (turn === r.turn && why !== "renew") fail({ failed: error instanceof Error ? error.message : "Something went wrong" })
    } finally {
      if (turn === r.turn) r.asking = false
    }
  }
  const latest = useRef(ask)
  latest.current = ask

  useEffect(() => {
    void latest.current("change")
  }, [type, id, version])

  useEffect(() => {
    // Not one long timer, because those wait longer when the computer sleeps.
    const timer = setInterval(() => {
      if (r.frame && !r.asking && Date.now() - r.answeredAt >= RENEW_MS) void latest.current("renew")
    }, CHECK_MS)

    const onMessage = ({ data, origin, source }: MessageEvent) => {
      const { frame } = r
      if (!frame || origin !== frame.origin || source !== element.current?.contentWindow || data?.type !== "powcket:ready") return
      frame.listening = true
      frame.expected = data.loaded !== true
      setHeard(true)
      // The page loads again after a message. If there were more, that page may have missed the last.
      const missed = frame.sent > 1
      frame.sent = 0
      if (missed) tell(frame)
    }

    // The browser refuses a frame when this page's security policy doesn't have its address.
    const onRefused = ({ effectiveDirective, originalPolicy }: SecurityPolicyViolationEvent) => {
      if (effectiveDirective !== "frame-src" || !r.frame) return
      const allowed = /frame-src ([^;]*)/.exec(originalPolicy)?.[1]?.split(" ") ?? []
      const problem = allowed.includes(r.frame.origin) ? "elsewhere" : "outdated"
      r.turn++
      r.asking = false
      r.stopped = true
      fail({ refused: problem })
    }

    window.addEventListener("message", onMessage)
    document.addEventListener("securitypolicyviolation", onRefused)
    return () => {
      r.turn++
      clearInterval(timer)
      window.removeEventListener("message", onMessage)
      document.removeEventListener("securitypolicyviolation", onRefused)
    }
  }, [r])

  return {
    preview,
    element,
    /** Whether a page ever said that it listens, so the website can be shown here. */
    heard,
    /** The frame has loaded a page. Unless that page said so before, it doesn't listen. */
    onLoad() {
      if (!r.frame) return
      r.frame.listening = r.frame.expected
      r.frame.expected = false
    },
    reload: () => void ask("reload"),
  }
}
