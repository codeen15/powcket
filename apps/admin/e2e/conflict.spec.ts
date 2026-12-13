import { expect, test, type Page } from "@playwright/test"
import { BASE_URL, joinAs, OWNER, ownerState, powcket, readDrafts } from "./support.ts"

const EDITOR = { name: "Eddie Editor", email: "eddie@example.com", password: "another long passphrase" }

const saved = (page: Page) => expect(page.getByTestId("save-state")).toHaveText("Saved")

test("warns the second person who saves an entry and lets them overwrite it", async ({ browser }) => {
  const owner = await browser.newContext({ storageState: ownerState() })
  const editor = await browser.newContext()
  try {
    // The owner creates the entry.
    const first = await owner.newPage()
    await first.goto("/admin/c/news/new")
    await first.getByLabel("Title").fill("Shared notice")
    await saved(first)
    await expect(first).not.toHaveURL(/\/new$/)
    const address = new URL(first.url()).pathname

    // A second person joins with an invite and opens the same entry.
    const invite = powcket("invite", "--role", "editor", "--url", BASE_URL)
    const link = /\S+\/admin\/join\?code=\S+/.exec(invite)?.[0]
    expect(link, invite).toBeDefined()
    const second = await editor.newPage()
    await joinAs(second, link!, EDITOR)
    await second.goto(address)
    await expect(second.getByLabel("Title")).toHaveValue("Shared notice")

    // The owner saves first, so the second person's version is out of date.
    await first.getByLabel("Title").fill("Shared notice from the owner")
    await saved(first)

    await second.getByLabel("Title").fill("Shared notice from the editor")
    const banner = second.getByRole("alert").filter({ hasText: "saved this entry while you were editing" })
    await expect(banner).toContainText(`${OWNER.name} saved this entry while you were editing. Reload to see their version, or overwrite it with yours.`)
    await expect(second.getByTestId("save-state")).toHaveText("Not saved")

    await banner.getByRole("button", { name: "Overwrite" }).click()
    await expect(banner).toBeHidden()
    await saved(second)

    const token = powcket("token", "create", "conflict", "--scope", "drafts")
    const id = address.split("/").pop()
    await expect
      .poll(async () => (await readDrafts("news", token)).find((entry) => entry.id === id)?.title)
      .toBe("Shared notice from the editor")
    const entry = (await readDrafts("news", token)).find((one) => one.id === id)
    expect(entry?.updatedBy).toMatchObject({ kind: "user", name: EDITOR.name })
  } finally {
    await owner.close()
    await editor.close()
  }
})
