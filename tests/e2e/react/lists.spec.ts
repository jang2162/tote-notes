import { fakeMemo } from "../../../src/backend/fake";
import { start } from "../helpers";
import { expect, test } from "./parts";

// The memo list's and the trash's controls drawn with React. The rows are the app's own either
// way: what they do is memo-list, list-keyboard and trash.spec.ts's, run with the part on too.

test.use({ parts: ["lists"] });

test("× and Escape empty the memo filter, and every memo is listed again", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("사과.md", ""), b: fakeMemo("배.md", "") } });
  const filter = page.getByRole("searchbox", { name: "메모 검색" });
  const names = page.locator(".memo-row .memo-name");
  await filter.fill("사과");
  await expect(names).toHaveText(["사과"]);
  await page.getByRole("button", { name: "검색어 지우기" }).click();
  await expect(names).toHaveCount(2);
  await expect(filter).toBeFocused();
  await filter.fill("없는 말");
  await expect(page.getByText("검색 결과가 없습니다")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(filter).toHaveValue("");
  await expect(names).toHaveCount(2);
});

test("the trash is left by its back button, and emptied while it holds a memo", async ({
  page,
}) => {
  await start(page, {
    memos: { a: fakeMemo("사과.md", "") },
    trash: { b: { ...fakeMemo("배.md", ""), deletedMs: 1 } },
  });
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  const empty = page.getByRole("button", { name: "휴지통 비우기" });
  await empty.click();
  await page.getByRole("button", { name: "휴지통 비우기" }).last().click();
  await expect(page.getByText("휴지통이 비어 있습니다")).toBeVisible();
  await expect(empty).toHaveCount(0);
  await page.getByRole("button", { name: "메모 목록" }).click();
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["사과"]);
});
