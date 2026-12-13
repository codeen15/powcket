import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const server = `http://127.0.0.1:${process.env.POWCKET_PORT ?? 4400}`

export default defineConfig({
  base: "/admin/",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "../../packages/server/admin",
    emptyOutDir: true,
    // Fonts are files, never inlined data: URLs, so the server's CSP (font-src falls back to 'self') allows them.
    assetsInlineLimit: 0,
  },
  server: {
    proxy: {
      "/api": server,
      "/files": server,
    },
  },
})
