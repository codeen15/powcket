import { availableParallelism } from "node:os"
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // With a worker per core, each starting its own PGlite and jsdom, the first tests in some files ran past their
    // timeouts. Half the cores finished sooner, with nothing timing out. At least two, so a 2-core CI runner doesn't
    // run every file one after another.
    maxWorkers: Math.max(2, Math.floor(availableParallelism() / 2)),
    projects: [
      {
        test: {
          name: "packages",
          environment: "node",
          include: ["packages/*/test/**/*.test.ts", "examples/*/test/**/*.test.{ts,tsx}"],
          testTimeout: 20_000,
          hookTimeout: 20_000,
        },
      },
      {
        test: {
          name: "admin",
          environment: "jsdom",
          include: ["apps/admin/test/**/*.test.{ts,tsx}"],
          setupFiles: ["apps/admin/test/setup.ts"],
          testTimeout: 20_000, // longer than one wait, see setup.ts
        },
      },
    ],
  },
})
