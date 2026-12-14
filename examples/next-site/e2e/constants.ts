import { resolve } from "node:path"

/** Where `powcket dev` runs. */
export const CMS = "http://127.0.0.1:4470"
/** Where the website runs, with `next start`. */
export const SITE = "http://127.0.0.1:4471"
/** The example website's folder. */
export const SITE_DIR = resolve(import.meta.dirname, "..")
