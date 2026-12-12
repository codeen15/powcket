#!/usr/bin/env node
import { createInterface } from "node:readline/promises"
import { runCli, type Io } from "./cli.ts"

const stop = new AbortController()
// Only the first signal is handled, so pressing Ctrl+C again stops right away.
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort())

const io: Io = {
  out: (text) => console.log(text),
  error: (text) => console.error(text),
  signal: stop.signal,
}
if (process.stdin.isTTY && process.stdout.isTTY)
  io.confirm = async (question, signal) => {
    const reader = createInterface({ input: process.stdin, output: process.stdout })
    // While the question is open, Ctrl+C arrives here instead of as a signal.
    reader.once("SIGINT", () => stop.abort())
    try {
      const answer = await reader.question(`${question} (y/N) `, { signal: AbortSignal.any([signal, stop.signal]) })
      return /^y(es)?$/i.test(answer.trim())
    } catch (error) {
      if ((error as Error).name === "AbortError") return false
      throw error
    } finally {
      reader.close()
    }
  }

process.exitCode = await runCli(process.argv.slice(2), io)
