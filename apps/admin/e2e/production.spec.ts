import { expect, test } from "@playwright/test"
import { copyFileSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { cli, joinAs, OWNER, startProduction } from "./support.ts"

const LOCKED =
  "Locked in production. Content types match the deployed schema file. Unlock to edit them here, then run powcket pull to bring the changes into your code."
const UNLOCK = "Edits made here apply to the live site at once. Developers need to run powcket pull before their next deploy."

test("unlocks the builder in production, saves a field live, pulls it, and restarts without pulling", async ({ browser }) => {
  let production = await startProduction()
  const context = await browser.newContext({ baseURL: production.url })
  try {
    const page = await context.newPage()
    const subtitleRow = page.getByRole("list", { name: "Fields" }).getByRole("link", { name: /^Subtitle\b/ })

    await test.step("joins as owner and finds the builder locked", async () => {
      await joinAs(page, production.joinUrl, OWNER)
      await page.goto("/admin/content-types")
      await expect(page.getByText(LOCKED)).toBeVisible()
      await expect(page.getByRole("textbox", { name: "Label" })).toBeDisabled()
      await expect(page.getByRole("button", { name: "Add field" })).toBeDisabled()
    })

    await test.step("unlocks, adds a field and saves it to the live site", async () => {
      await page.getByRole("button", { name: "Unlock editing" }).click()
      const dialog = page.getByRole("dialog", { name: "Unlock editing?" })
      await expect(dialog.getByText(UNLOCK)).toBeVisible()
      await dialog.getByRole("button", { name: "Unlock editing" }).click()
      await expect(page.getByText(`Unlocked by ${OWNER.name}.`)).toBeVisible()

      await page.getByRole("button", { name: "Add field" }).click()
      await page.getByRole("menu", { name: "Field types" }).getByRole("menuitem", { name: "Text", exact: true }).click()
      const naming = page.getByRole("group", { name: "New text field" })
      await naming.getByRole("textbox", { name: "Label" }).fill("Subtitle")
      await naming.getByRole("button", { name: "Add" }).click()
      await page.getByRole("button", { name: "Save changes" }).click()
      const summary = page.getByRole("dialog", { name: "Save changes?" })
      await expect(summary).toContainText('Add field "subtitle" to "news"')
      await summary.getByRole("button", { name: "Save changes" }).click()
      await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
      await expect(subtitleRow).toBeVisible()
      // In production a save is a live edit. Only powcket pull writes it to the file.
      expect(readFileSync(production.schema, "utf8")).not.toContain("subtitle:")
    })

    // The file as it was deployed, before pulling
    const deployed = join(dirname(production.schema), "deployed.schema.ts")
    copyFileSync(production.schema, deployed)

    await test.step("pulls the live edit into the schema file", async () => {
      const said = cli("pull", "--schema", production.schema, "--database", production.database)
      expect(said).toContain('Add field "subtitle" to "news"')
      const pulled = readFileSync(production.schema, "utf8")
      expect(pulled).toContain("subtitle:")
      expect(pulled).toContain("pulledRevision")
    })

    await test.step("restarts on the file from before the pull, and keeps the live edit", async () => {
      await production.stop()
      production = await startProduction({ schema: deployed, database: production.database })
      expect(production.output()).toContain("Run powcket pull")
      // The session was kept in the database, so the owner is still logged in
      await page.goto("/admin/content-types?type=collections.news")
      await expect(subtitleRow).toBeVisible()
      await expect(page.getByText(`Unlocked by ${OWNER.name}.`)).toBeVisible()
    })
  } finally {
    await context.close()
    await production.stop()
  }
})
