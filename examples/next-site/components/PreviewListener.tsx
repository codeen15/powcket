"use client"

import { onPreviewChange } from "@powcket/sdk/preview"
import { useEffect } from "react"

/** Loads the page again after each save in powcket's admin. It does nothing outside the admin's preview. */
export function PreviewListener() {
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_POWCKET_URL
    return url ? onPreviewChange(url) : undefined
  }, [])
  return null
}
