// Applies the saved theme before first paint. Loaded by a plain <script> because the CSP forbids inline scripts.
// Keep the storage key and values in step with src/theme.ts.
;(function () {
  var choice = null
  try {
    choice = localStorage.getItem("powcket-theme")
  } catch (e) {}
  if (choice !== "light" && choice !== "dark") {
    choice = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  }
  document.documentElement.dataset.theme = choice
})()
