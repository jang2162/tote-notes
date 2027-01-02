import type { Locator, Page } from "@playwright/test";

import { fakeFile, fakeMemo, type FakeData } from "../../../src/backend/fake";
import type { PopupMenuItem } from "../../../src/backend/types";
import { menu, paneSession, pickMenu, start } from "../helpers";
import { ACTIVE_TITLE, expect, TAB, TAB_BAR, test } from "./parts";

// 새 메모 beside the memo search, and 미리보기 and ⋯ at the end of each pane's tab bar. What the ⋯ menu
// has for each kind of tab is in src/app/context-menus.test.ts.

test.use({ parts: ["tabs", "lists", "bars", "dialogs"] });

const memos = {
  a: fakeMemo("가.md", "# 가\n\n첫째", { modifiedMs: 3 }),
  b: fakeMemo("나.md", "# 나\n\n둘째", { modifiedMs: 2 }),
  s: fakeMemo("다.sh", "echo 셋째", { modifiedMs: 1 }),
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00]);
const tab = (memoId: string) => ({ kind: "memo", memoId });
const editor = (at: Page | Locator) => at.locator(".cm-content");
const button = (at: Page | Locator, name: string) => at.getByRole("button", { name, exact: true });
const pane = (page: Page, index: number) => page.locator(".pane").nth(index);
const findField = (at: Page | Locator) => at.locator(".find-bar-input").first();
const lastMenu = (page: Page): Promise<PopupMenuItem[]> =>
  page.evaluate(() => window.__tote.backend.data.popupMenus?.at(-1) ?? []);

const open = (page: Page, patch: Partial<FakeData> = {}) =>
  start(page, { memos, session: paneSession([[tab("a"), tab("s")]]), ...patch });

test("새 메모 makes one and has the keys in it, named by its shortcut", async ({ page }) => {
  await open(page);
  await expect(editor(page)).toContainText("첫째");
  await button(page, "새 메모").click();
  await expect(page.locator(TAB)).toHaveCount(3);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("바로 적기");
  await expect(editor(page)).toHaveText("바로 적기");
  await editor(page).hover();
  await button(page, "새 메모").hover();
  await expect(page.getByRole("tooltip")).toHaveText("새 메모 (⌘N)");
});

test("미리보기 goes to the preview and back, and says which it is", async ({ page }) => {
  await open(page);
  const preview = button(page, "미리보기");
  await expect(preview).toHaveAttribute("aria-pressed", "false");
  await preview.click();
  await expect(page.locator("iframe.viewer-frame")).toBeVisible();
  await expect(preview).toHaveAttribute("aria-pressed", "true");
  // The button says it: no sentence in the status bar besides.
  await expect(page.locator(".status-message")).toHaveText("");
  await preview.click();
  await expect(editor(page)).toBeFocused();
  await expect(preview).toHaveAttribute("aria-pressed", "false");
  // The menu's way turns the same button.
  await menu(page, "toggle-preview");
  await expect(preview).toHaveAttribute("aria-pressed", "true");
  // A script has no preview.
  await page.locator(TAB, { hasText: "다.sh" }).click();
  await expect(editor(page)).toHaveText("echo 셋째");
  await expect(preview).toHaveCount(0);
  await expect(button(page, "메모 메뉴")).toBeVisible();
});

test("⋯ shows the macOS menu with the names and shortcuts there are now", async ({ page }) => {
  await open(page);
  await button(page, "메모 메뉴").click();
  await expect.poll(async () => (await lastMenu(page)).length).toBe(14);
  const named = (items: PopupMenuItem[]) =>
    items.filter((item) => !item.separator).map((item) => [item.text, item.accelerator]);
  expect(named(await lastMenu(page))).toEqual([
    ["찾기…", "CmdOrCtrl+F"],
    ["바꾸기…", "Alt+CmdOrCtrl+F"],
    ["이전 버전…", undefined],
    ["이름 바꾸기…", undefined],
    ["오른쪽으로 분할", "CmdOrCtrl+\\"],
    ["아래로 분할", "CmdOrCtrl+Shift+\\"],
    ["탭을 새 창으로 이동", undefined],
    ["Finder에서 보기", undefined],
    ["경로 복사", undefined],
    ["휴지통으로 이동", undefined],
  ]);
  await page.evaluate(() =>
    window.__tote.backend.patchSettings({
      shortcuts: { find: "CmdOrCtrl+Shift+K", "toggle-preview": "CmdOrCtrl+Shift+M" },
    }),
  );
  await button(page, "미리보기").hover();
  await expect(page.getByRole("tooltip")).toHaveText("미리보기 (⇧⌘M)");
  await button(page, "메모 메뉴").click();
  await expect
    .poll(async () => (await lastMenu(page))[0])
    .toEqual({ id: "find", text: "찾기…", accelerator: "CmdOrCtrl+Shift+K" });
});

test("찾기… and 바꾸기… open the bar with the keys in it, and what is typed at once goes there", async ({
  page,
}) => {
  await open(page);
  await pickMenu(page, "find");
  await button(page, "메모 메뉴").click();
  await expect(findField(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  // The key, and a letter in the same turn.
  await editor(page).press("Meta+f");
  await page.keyboard.insertText("첫");
  await expect(findField(page)).toHaveValue("첫");
  await expect(editor(page)).toContainText("첫째");
  await page.keyboard.press("Escape");
  await pickMenu(page, "replace");
  await button(page, "메모 메뉴").click();
  await expect(page.locator(".find-bar-input")).toHaveCount(2);
  await expect(findField(page)).toBeFocused();
});

test("the buttons act on the pane they are in", async ({ page }) => {
  await open(page, { session: paneSession([[tab("a")], [tab("b")]]) });
  await expect(editor(pane(page, 1))).toContainText("둘째");
  await editor(pane(page, 0)).click();
  await button(pane(page, 1), "미리보기").click();
  await expect(pane(page, 1).locator("iframe.viewer-frame")).toBeVisible();
  await expect(pane(page, 0).locator("iframe.viewer-frame")).toHaveCount(0);
  await button(pane(page, 1), "미리보기").click();
  await editor(pane(page, 0)).click();
  await pickMenu(page, "find");
  await button(pane(page, 1), "메모 메뉴").click();
  await expect(findField(pane(page, 1))).toBeFocused();
  await expect(pane(page, 0).locator(".find-bar-input")).toHaveCount(0);
});

test("a picture has no 찾기…, and a pane with no tab has no buttons", async ({ page }) => {
  await open(page, {
    memos: { ...memos, p: { ...fakeMemo("그림.png", ""), data: fakeFile(PNG) } },
    session: paneSession([[tab("p")]]),
  });
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("그림.png");
  await expect(button(page, "미리보기")).toHaveCount(0);
  await button(page, "메모 메뉴").click();
  await expect.poll(async () => (await lastMenu(page))[0]?.text).toBe("이름 바꾸기…");
  await menu(page, "find");
  await expect(page.locator(".status-message")).toHaveText("이 탭에서는 찾을 수 없습니다");
  await menu(page, "close-tab");
  await expect(page.locator(TAB)).toHaveCount(0);
  await expect(button(page, "메모 메뉴")).toHaveCount(0);
});

test("⌘F of a file too large for the editor goes to its viewer's field", async ({ page }) => {
  await open(page, {
    files: { "/x/big.txt": fakeFile(`${"가".repeat(200_001)}\n끝`) },
    picks: ["/x/big.txt"],
  });
  await menu(page, "open-file");
  const field = page.locator(".large-text input").first();
  await expect(field).toBeVisible();
  await menu(page, "find");
  await expect(field).toBeFocused();
  await menu(page, "replace");
  await expect(page.locator(".status-message")).toHaveText("이 탭에서는 바꿀 수 없습니다");
});

test("many tabs scroll beside the buttons", async ({ page }) => {
  const many = Object.fromEntries(
    Array.from({ length: 14 }, (_, i) => [`m${i}`, fakeMemo(`긴 이름의 메모 ${i}.md`, `${i}`)]),
  );
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page, { memos: many, session: paneSession([Object.keys(many).map(tab)]) });
  await expect(page.locator(TAB)).toHaveCount(14);
  const box = async (at: Locator) => (await at.boundingBox())!;
  const bar = await box(page.locator(TAB_BAR));
  const tools = await box(button(page, "미리보기"));
  expect(bar.x + bar.width).toBeLessThanOrEqual(tools.x);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
});

test("a double click on the bar's free end makes a memo, and a tab dropped on the buttons goes last", async ({
  page,
}) => {
  await open(page, { session: paneSession([[tab("a"), tab("s")], [tab("b")]]) });
  const right = pane(page, 1);
  const bar = (await right.locator(TAB_BAR).boundingBox())!;
  await page.mouse.dblclick(bar.x + bar.width - 12, bar.y + bar.height / 2);
  await expect(right.locator(TAB)).toHaveCount(2);

  const from = (await pane(page, 0).locator(TAB, { hasText: "가" }).boundingBox())!;
  const to = (await button(right, "메모 메뉴").boundingBox())!;
  await page.mouse.move(from.x + 12, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x - 60, to.y + to.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(right.locator(TAB)).toHaveCount(3);
  await expect(right.locator(TAB).last()).toContainText("가");
});

test("the line over the focused pane runs over its buttons too", async ({ page }) => {
  await open(page, { session: paneSession([[tab("a")], [tab("b")]]) });
  const lines = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".pane")].map((pane) => {
        const { left, right, top } = pane.getBoundingClientRect();
        // What is drawn at the top edge, at the tabs and at the buttons.
        return [left + 3, right - 3].map((x) => {
          for (const el of document.elementsFromPoint(x, top + 1)) {
            const shadow = getComputedStyle(el).boxShadow;
            if (/inset/.test(shadow) && / 2px 0px/.test(shadow)) return true;
          }
          return false;
        });
      }),
    );
  await expect.poll(lines).toEqual([
    [true, true],
    [false, false],
  ]);
  await editor(pane(page, 1)).click();
  await expect.poll(lines).toEqual([
    [false, false],
    [true, true],
  ]);
});
