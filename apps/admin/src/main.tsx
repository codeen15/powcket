import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./styles/app.css"
import { followTheme } from "./theme.ts"

followTheme()

// Routing arrives with the next task. Until then the admin shows its mark while it loads.
function App() {
  return (
    <main className="grid min-h-screen place-items-center bg-body text-text">
      <div className="flex items-center gap-2 text-lg font-bold" role="status">
        <span aria-hidden="true" className="grid h-ctl w-ctl place-items-center rounded-sm bg-accent text-on-accent">
          p
        </span>
        <span>powcket</span>
        <span className="font-normal text-muted">Loading…</span>
      </div>
    </main>
  )
}

const root = document.getElementById("root")
if (!root) throw new Error("The admin page has no #root element")
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
