import { fakeMemo } from "../../../src/backend/fake";
import { start } from "../helpers";
import { expect, test } from "./parts";

// The sidebar's buttons, the workspace switcher and the searches drawn with React. What they do is
// switcher, sidebar-*, search and large-text*.spec.ts's, run with the part on too.

test.use({ parts: ["sidebar"] });

test("a tooltip or the switcher's menu leaves the window's layout where it is", async ({
  page,
}) => {
  await start(page, { memos: { m: fakeMemo("회의.md", "안건") } });
  const foot = page.locator(".sidebar-footer");
  const before = await foot.boundingBox();
  await page.getByRole("button", { name: "휴지통", exact: true }).hover();
  // Moved again: the first pointer after a load is not a hover to the part.
  await page.mouse.move(400, 300);
  await page.getByRole("button", { name: "휴지통", exact: true }).hover();
  await expect(page.getByRole("tooltip")).toHaveText("휴지통 (0개)");
  expect(await foot.boundingBox()).toEqual(before);
  await page.mouse.move(400, 300);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.locator(".ws-switcher-button").click();
  await expect(page.getByRole("menu")).toBeVisible();
  expect(await page.locator(".sidebar-footer").boundingBox()).toEqual(before);
});

test("the switcher marks this window's workspace and opens on it", async ({ page }) => {
  await start(page, { memos: { m: fakeMemo("회의.md", "안건") } });
  await page.locator(".ws-switcher-button").click();
  const current = page.getByRole("menuitemradio", { checked: true });
  await expect(current).toHaveCount(1);
  await expect(current).toBeFocused();
  await expect(page.getByRole("menuitem")).toHaveText(["새 워크스페이스…", "워크스페이스 관리…"]);
});
