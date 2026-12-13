import { expect, test } from "@playwright/test"
import { joinAs, OWNER, ownerState, setting } from "./support.ts"

test("joins with the link, then creates and publishes a News entry", async ({ page }) => {
  await joinAs(page, setting("POWCKET_JOIN_URL"), OWNER)
  // The other tests start from this session.
  await page.context().storageState({ path: ownerState() })

  await page.goto("/admin/c/news")
  await expect(page.getByRole("heading", { name: "News" })).toBeVisible()
  await page.getByRole("button", { name: "New entry" }).first().click()
  await expect(page).toHaveURL(/\/admin\/c\/news\/new$/)

  await page.getByLabel("Title").fill("Spring opening hours")
  await page.getByLabel("Category").selectOption("Announcements")
  // The slug follows the title.
  await expect(page.getByLabel("Slug")).toHaveValue("spring-opening-hours")
  await expect(page.getByTestId("save-state")).toHaveText("Saved")
  // After the first save the entry has its own address.
  await expect(page).toHaveURL(/\/admin\/c\/news\/[^/]+$/)
  await expect(page).not.toHaveURL(/\/new$/)

  await page.getByRole("button", { name: "Publish", exact: true }).first().click()
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).locator("..").getByText("Published", { exact: true })).toBeVisible()

  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "News" }).click()
  const row = page.getByRole("row").filter({ hasText: "Spring opening hours" })
  await expect(row).toHaveCount(1)
  await expect(row.getByText("Published", { exact: true })).toBeVisible()
})
