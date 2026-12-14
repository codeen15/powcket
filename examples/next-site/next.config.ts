import type { NextConfig } from "next"

const config: NextConfig = {
  // In this repository the powcket packages are TypeScript source, so Next compiles them. Installed from npm they are
  // JavaScript, and this line isn't needed.
  transpilePackages: ["@powcket/sdk", "@powcket/schema"],
  // `pnpm typecheck` checks this site with the repository's tsc, so the build doesn't check the types again.
  typescript: { ignoreBuildErrors: true },
}

export default config
