import { queryOptions } from "@tanstack/react-query"
import { api } from "./client.ts"

// These mirror what the server's preview routes send and take (packages/server/src/api/preview.ts). The admin never
// imports the server, so a change there needs the same change here.

/** Where the website runs, or null if nobody has said. */
export type PreviewSettings = { url: string | null }

export const savePreviewUrl = (url: string | null) => api<PreviewSettings>("PUT", "/api/settings/preview", { url })
export const previewSettingsQuery = queryOptions({
  queryKey: ["preview-settings"],
  queryFn: () => api<PreviewSettings>("GET", "/api/settings/preview"),
  staleTime: 0,
})

/** An entry's page on the website, with a key in its address, or what is needed before there is one. */
export type PreviewAnswer = { url: string } | { needs: "page" | "website" } | { needs: "values"; fields: string[] }

/** The address works for an hour. A singleton has no id. */
export const requestPreview = (entry: { type: string; id?: string }) => api<PreviewAnswer>("POST", "/api/preview", entry)
