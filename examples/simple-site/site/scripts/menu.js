// Opens and closes the menu on small screens.
const button = document.querySelector(".menu-button")
const menu = document.getElementById("menu")
if (button && menu) {
  button.addEventListener("click", () => {
    const open = button.getAttribute("aria-expanded") !== "true"
    button.setAttribute("aria-expanded", String(open))
    menu.classList.toggle("is-open", open)
  })
}
