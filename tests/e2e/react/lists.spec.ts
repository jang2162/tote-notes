import { fakeMemo } from "../../../src/backend/fake";
import { start, textContrast } from "../helpers";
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

for (const scheme of ["dark", "light"] as const) {
  test(`the rows' small text can be read on the open memo's row and where it was found (${scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await start(page, {
      memos: { a: fakeMemo("사과.md", "# 사과\n빨갛고 달다") },
      trash: { b: { ...fakeMemo("배.md", "노랗다"), deletedMs: 1 } },
    });
    await page.locator(".memo-row").click();
    const open = page.locator(".memo-row.active");
    await expect(open).toBeVisible();
    for (const text of [".memo-ext", ".memo-when", ".memo-preview"])
      expect(await textContrast(open.locator(text)), text).toBeGreaterThanOrEqual(4.5);
    await page.getByRole("searchbox", { name: "메모 검색" }).fill("달다");
    const found = page.locator(".memo-hit mark");
    await expect(found).toHaveText("달다");
    expect(await textContrast(found), "mark").toBeGreaterThanOrEqual(4.5);
    await page.getByRole("button", { name: "휴지통", exact: true }).click();
    await page.locator(".trash-row").click();
    const when = page.locator(".trash-row.active .trash-when");
    await expect(when).toBeVisible();
    expect(await textContrast(when), ".trash-when").toBeGreaterThanOrEqual(4.5);
  });
}
