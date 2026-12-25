import { fakeMemo } from "../../../src/backend/fake";
import { menu, start } from "../helpers";
import { expect, test } from "./parts";

// What 빠른 열기 and the language picker do with the keys beyond the part itself
// (src/ui-react/palette-keys.ts). The rest is quick-open and language.spec.ts's, run with the
// parts on too.

test.use({ parts: ["quick", "dialogs"] });

const memos = {
  a: fakeMemo("회의록.md", "첫째", { modifiedMs: 2 }),
  b: fakeMemo("회의 준비.md", "둘째", { modifiedMs: 1 }),
};

test("Enter that ends a composition opens nothing; the next one does", async ({ page }) => {
  await start(page, { memos });
  await menu(page, "quick-open");
  const box = page.getByRole("dialog", { name: "빠른 열기" });
  const input = box.locator("input");
  await input.fill("회의록");
  // WebKit's: the composition has ended already, and only the key code says so.
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: false, keyCode: 229 });
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(box).toHaveCount(1);
  await input.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(page.locator(".cm-content")).toHaveText("첫째");
});

test("Enter with nothing typed opens the first memo", async ({ page }) => {
  await start(page, { memos });
  await menu(page, "quick-open");
  await expect(page.locator("[role=menuitem][data-focused]")).toHaveText("회의록.md");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-content")).toHaveText("첫째");
});
