import AxeBuilder from "@axe-core/playwright"
import { expect, type Page } from "@playwright/test"
import { join } from "node:path"

// Reference images of some screens in each theme. They are kept for people to look at, never compared.
const SCREENSHOTS = join(import.meta.dirname, "screenshots")

/** Runs axe on the page, and saves a picture of it first unless `screenshot` is false. */
export async function check(page: Page, name: string, theme: string, { screenshot = true } = {}): Promise<void> {
  // Fonts are bundled; wait for them so the picture shows the real type.
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme)
  if (screenshot) await page.screenshot({ path: join(SCREENSHOTS, `${name}-${theme}.png`) })
  const { violations } = await new AxeBuilder({ page }).analyze()
  const found = violations.map(({ id, impact, help, nodes }) => `${id} (${impact}): ${help}\n${nodes.map((node) => `  ${node.target.join(" ")}\n    ${node.failureSummary?.replaceAll("\n", "\n    ")}`).join("\n")}`)
  expect(found, `axe found problems on the ${name} screen in ${theme}`).toEqual([])
}
