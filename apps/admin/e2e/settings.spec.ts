import { expect, test } from "@playwright/test"
import { BASE_URL, joinAs, ownerState } from "./support.ts"

test.use({ storageState: async ({}, use) => use(ownerState()) })

const INVITED = { name: "Ivy Invited", email: "ivy@example.com", password: "a passphrase from the invite" }

test("invites an editor, changes their role and back, then removes them", async ({ page, browser }) => {
  await page.goto("/admin/settings/invites")
  await page.getByRole("button", { name: "Invite someone" }).click()
  await page.getByRole("combobox", { name: "Role" }).selectOption("editor")
  await page.getByRole("button", { name: "Create invite" }).click()
  const link = await page.getByRole("textbox", { name: "Invite link" }).inputValue()
  expect(link).toMatch(new RegExp(`^${BASE_URL}/admin/join\\?code=\\S+$`))
  await page.getByRole("button", { name: "Done" }).click()

  // A new context takes this file's options, so it is told to start logged out
  const theirs = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  try {
    const them = await theirs.newPage()
    await joinAs(them, link, INVITED)

    await page.goto("/admin/settings/team")
    const role = page.getByRole("combobox", { name: `Role for ${INVITED.name}` })
    await expect(role).toHaveValue("editor")
    // Each change is read back from the server after a reload
    for (const next of ["owner", "editor"]) {
      const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes("/api/users/"))
      await role.selectOption(next)
      expect((await saved).ok()).toBe(true)
      await page.reload()
      await expect(role).toHaveValue(next)
    }

    await page.getByRole("button", { name: `Remove ${INVITED.name}` }).click()
    const dialog = page.getByRole("dialog", { name: `Remove ${INVITED.name}? They can no longer log in. Their saved work stays.` })
    await dialog.getByRole("button", { name: "Remove" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole("cell", { name: INVITED.email, exact: true })).toBeHidden()

    // Their session ended with their account, so the next thing they open sends them to log in
    await them.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Pages" }).click()
    await expect(them).toHaveURL(/\/admin\/login/)
  } finally {
    await theirs.close()
  }
})

test("creates a read token, reads content with it, then removes it", async ({ page }) => {
  await page.goto("/admin/settings/tokens")
  await page.getByRole("button", { name: "New token" }).click()
  await page.getByLabel("Name").fill("Settings website")
  await page.getByRole("radio", { name: /^Read/ }).check()
  await page.getByRole("button", { name: "Create token" }).click()
  const secret = await page.getByRole("textbox", { name: "Token" }).inputValue()
  await expect(page.getByText("Copy this token into the place that uses it. It can't be shown again.")).toBeVisible()
  await page.getByRole("button", { name: "Done" }).click()

  const read = () => fetch(`${BASE_URL}/api/content/news`, { headers: { authorization: `Bearer ${secret}` } })
  const allowed = await read()
  expect(allowed.status, await allowed.text()).toBe(200)

  await page.getByRole("button", { name: "Remove Settings website" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click()
  await expect(page.getByRole("cell", { name: "Settings website", exact: true })).toBeHidden()
  expect((await read()).status).toBe(401)
})
