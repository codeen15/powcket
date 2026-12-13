import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./styles/app.css"
import { createAppRouter, watchSession } from "./router.ts"
import { followTheme } from "./theme.ts"

followTheme()

const queryClient = new QueryClient()
const router = createAppRouter(queryClient)
watchSession(router, queryClient)

const root = document.getElementById("root")
if (!root) throw new Error("The admin page has no #root element")
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
