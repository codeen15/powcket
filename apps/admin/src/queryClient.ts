import { QueryClient } from "@tanstack/react-query"

/** The app's one QueryClient. It lives here so code outside React can reach the cache too. */
export const queryClient = new QueryClient()
