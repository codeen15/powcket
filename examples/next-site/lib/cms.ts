import type { Entry } from "@powcket/schema"
import { createClient } from "@powcket/sdk"
import type { Schema } from "../powcket.schema.ts"

/**
 * A client for powcket, at POWCKET_URL with the token in POWCKET_TOKEN. With a preview key it reads drafts, for
 * powcket's preview.
 */
export function cms(previewKey?: string) {
  const url = process.env.POWCKET_URL
  if (!url) throw new Error("Set POWCKET_URL to the address of powcket, such as http://localhost:4400.")
  return createClient<Schema>({ url, token: process.env.POWCKET_TOKEN, preview: previewKey })
}

/** A page, read with its blocks' files included. */
export type Page = Entry<Schema, Schema["collections"]["pages"], "published", { body: true }>
/** The props of a block's component. */
export type Block<T extends Page["body"][number]["type"]> = Extract<Page["body"][number], { type: T }>
