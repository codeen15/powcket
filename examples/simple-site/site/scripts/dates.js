// Writes dates the same way everywhere, with Day.js from a CDN. Without it, the date from the page stays.
for (const time of document.querySelectorAll("time[data-date]")) {
  const value = time.getAttribute("datetime")
  if (value && window.dayjs) {
    time.textContent = window.dayjs(value).format("D MMMM YYYY")
    time.dataset.formatted = ""
  }
}
