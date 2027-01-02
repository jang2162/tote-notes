import { expect, test, type Locator, type Page } from "@playwright/test";

import { fakeFile, fakeMemo } from "../../src/backend/fake";
import { FAKE_SHORTCUT_COMMANDS } from "../../src/backend/fake-shortcuts";
import {
  ACTIVE_TITLE,
  MODAL,
  TAB,
  TAB_TITLE,
  drawnWithReact,
  menu,
  paneSession,
  start,
} from "./helpers";

// 빠른 열기 (⌘P) and the command palette (spec 2026-11-14), opened by the menu item's id: e2e
// cannot press a menu shortcut (docs/guides/development.md 「e2e 는 메뉴 단축키를 누르지 못한다」).

const memos = {
  a: fakeMemo("가계부.md", "첫째"),
  b: fakeMemo("회의록.md", "둘째"),
  c: fakeMemo("장보기.md", "셋째"),
};
const memoTab = (memoId: string) => ({ kind: "memo", memoId });

const box = (page: Page) => page.getByRole("dialog", { name: "빠른 열기" });
const inPalette = drawnWithReact("quick");
const input = (page: Page) => box(page).locator("input");
const rows = (page: Page) =>
  box(page).locator(inPalette ? "[role=menuitem]:has([data-quick-name])" : "[role=option]");
const QUICK_NAME = inPalette ? "[data-quick-name]" : ".quick-open-name";
const QUICK_DETAIL = inPalette ? ".tn-detail" : ".quick-open-detail";
const QUICK_KEYS = inPalette ? "kbd" : ".quick-open-keys";
const nothing = (page: Page) =>
  inPalette ? box(page).getByText("검색 결과가 없습니다") : box(page).locator(".quick-open-none");

/** How many rows there are: the plain list draws only those in view. */
const expectFound = (page: Page, count: number) =>
  inPalette
    ? expect(rows(page)).toHaveCount(count)
    : expect(rows(page).first()).toHaveAttribute("aria-setsize", String(count));

/** Whether `row` is the one Enter opens. */
async function expectSelected(row: Locator, on = true): Promise<void> {
  if (!inPalette) return expect(row).toHaveAttribute("aria-selected", String(on));
  if (on) await expect(row).toHaveAttribute("data-focused");
  else await expect(row).not.toHaveAttribute("data-focused");
}
const panes = (page: Page) => page.locator(".pane");
const pane = (page: Page, index: number) => panes(page).nth(index);
const activeTitle = (page: Page, index: number) => pane(page, index).locator(ACTIVE_TITLE);

async function openQuick(page: Page): Promise<void> {
  await menu(page, "quick-open");
  await expect(input(page)).toBeFocused();
}

test("the menu item opens it; typed and Enter, the memo opens in the focused pane", async ({
  page,
}) => {
  await start(page, { memos, session: paneSession([[memoTab("a")]]) });
  await expect(activeTitle(page, 0)).toHaveText("가계부");
  await openQuick(page);
  await input(page).fill("회의");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator(QUICK_NAME)).toHaveText("회의록.md");
  await expectSelected(rows(page).first());
  await expect(rows(page).first().locator("b")).toHaveText(["회의"]);
  await input(page).press("Enter");
  await expect(box(page)).toHaveCount(0);
  await expect(pane(page, 0).locator(TAB_TITLE)).toHaveText(["가계부", "회의록"]);
  await expect(activeTitle(page, 0)).toHaveText("회의록");
  await expect(pane(page, 0).locator(".cm-content")).toHaveText("둘째");
  await expect(pane(page, 0).locator(".cm-content")).toBeFocused();
});

test("a memo open in another pane is shown there, not opened again", async ({ page }) => {
  await start(page, {
    memos,
    session: paneSession([[memoTab("a")], [memoTab("b")]], { focusedPane: 0 }),
  });
  await expect(pane(page, 0)).toHaveClass(/\bfocused\b/);
  await openQuick(page);
  await input(page).fill("회의");
  await input(page).press("Enter");
  await expect(box(page)).toHaveCount(0);
  await expect(pane(page, 1)).toHaveClass(/\bfocused\b/);
  await expect(pane(page, 0).locator(TAB_TITLE)).toHaveText(["가계부"]);
  await expect(pane(page, 1).locator(TAB_TITLE)).toHaveText(["회의록"]);
  await expect(pane(page, 1).locator(".cm-content")).toBeFocused();
});

test("an external file open in another window is listed with its folder, and shown there", async ({
  page,
}) => {
  await start(page, {
    memos,
    files: { "/srv/deploy/run.sh": fakeFile("echo hi\n") },
    places: { "external:/srv/deploy/run.sh": "ws-9" },
  });
  await openQuick(page);
  await input(page).fill("run");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator(QUICK_NAME)).toHaveText("run.sh");
  await expect(rows(page).first().locator(QUICK_DETAIL)).toHaveText("/srv/deploy");
  await input(page).press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.reveals))
    .toEqual([{ label: "ws-9", tab: { kind: "external", path: "/srv/deploy/run.sh" } }]);
  await expect(page.locator(TAB)).toHaveCount(0);
});

test("a row clicked opens its memo", async ({ page }) => {
  await start(page, { memos });
  await openQuick(page);
  await rows(page).filter({ hasText: "장보기" }).click();
  await expect(box(page)).toHaveCount(0);
  await expect(activeTitle(page, 0)).toHaveText("장보기");
  await expect(page.locator(".cm-content")).toHaveText("셋째");
});

test("Escape closes it and gives the keys back to the editor", async ({ page }) => {
  await start(page, { memos, session: paneSession([[memoTab("a")]]) });
  await page.locator(".cm-content").click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await openQuick(page);
  await input(page).fill("회의");
  await input(page).press("Escape");
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(TAB_TITLE)).toHaveText(["가계부"]);
});

test("Enter that finishes a composition does not open", async ({ page }) => {
  await start(page, { memos, session: paneSession([[memoTab("a")]]) });
  await openQuick(page);
  await input(page).fill("회의");
  await input(page).dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(box(page)).toHaveCount(1);
  // WebKit's real case: the composition already ended, only the key code says so.
  await input(page).dispatchEvent("keydown", { key: "Enter", isComposing: false, keyCode: 229 });
  await expect(box(page)).toHaveCount(1);
  await expect(page.locator(TAB_TITLE)).toHaveText(["가계부"]);
  await input(page).press("Enter");
  await expect(box(page)).toHaveCount(0);
  await expect(activeTitle(page, 0)).toHaveText("회의록");
});

test("with nothing typed, the memos most recently viewed come first; ↓ and Enter opens", async ({
  page,
}) => {
  await start(page, {
    memos: {
      a: { ...memos.a, viewedMs: 5 },
      b: { ...memos.b, viewedMs: 9 },
      // Never viewed: counts as viewed when it was last modified.
      c: { ...memos.c, modifiedMs: 7 },
    },
  });
  await openQuick(page);
  await expect(rows(page).locator(QUICK_NAME)).toHaveText(["회의록.md", "장보기.md", "가계부.md"]);
  await input(page).press("ArrowDown");
  await expectSelected(rows(page).nth(1));
  await expectSelected(rows(page).nth(0), false);
  await input(page).press("ArrowUp");
  // Stays at the top; React's list would go on from the end.
  if (!inPalette) await input(page).press("ArrowUp");
  await expectSelected(rows(page).nth(0));
  await input(page).press("ArrowDown");
  await input(page).press("Enter");
  await expect(activeTitle(page, 0)).toHaveText("장보기");
});

test("nothing matching says so in one line", async ({ page }) => {
  await start(page, { memos });
  await openQuick(page);
  await input(page).fill("없는메모");
  await expect(rows(page)).toHaveCount(0);
  await expect(nothing(page)).toHaveText("검색 결과가 없습니다");
  await input(page).press("Enter");
  await expect(box(page)).toHaveCount(1);
  await input(page).fill(">없는명령");
  await expect(nothing(page)).toHaveText("검색 결과가 없습니다");
  await input(page).fill("가");
  await expect(nothing(page)).toBeHidden();
});

test("> lists the app commands with their keys, and Enter runs one as its menu item", async ({
  page,
}) => {
  await start(page, { memos, session: paneSession([[memoTab("a")]]) });
  await openQuick(page);
  await input(page).fill(">");
  // Every app command but quick open itself; only the rows in view are drawn.
  await expectFound(page, FAKE_SHORTCUT_COMMANDS.length - 1);
  await expect(rows(page).first().locator(QUICK_NAME)).toHaveText("업데이트 확인…");
  await input(page).fill(">탭을새창");
  await expect(rows(page).first().locator(QUICK_NAME)).toHaveText("탭을 새 창으로 이동");
  await input(page).fill(">빠른열기");
  await expect(rows(page)).toHaveCount(0);
  await input(page).fill("> 새메모");
  const first = rows(page).first();
  await expect(first.locator(QUICK_NAME)).toHaveText("새 메모");
  // At the row's end on React's, beside the keys.
  if (inPalette) await expect(first.getByText("파일", { exact: true })).toBeVisible();
  else await expect(first.locator(QUICK_DETAIL)).toHaveText("파일");
  await expect(first.locator(QUICK_KEYS)).toHaveText("⌘N");
  await input(page).press("Enter");
  await expect(box(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.menuCommandRuns))
    .toEqual(["new-memo"]);
  await expect(page.locator(TAB)).toHaveCount(2);
});

test("the menu item again while it is open does nothing", async ({ page }) => {
  await start(page, { memos });
  await openQuick(page);
  await input(page).fill("회의");
  await menu(page, "quick-open");
  await expect(box(page)).toHaveCount(1);
  await expect(input(page)).toHaveValue("회의");
});

test("only the rows in view are drawn; the one picked is scrolled to and drawn", async ({
  page,
}) => {
  const many = Object.fromEntries(
    Array.from({ length: 120 }, (_, i) => [
      `m${i}`,
      { ...fakeMemo(`메모 ${String(i).padStart(3, "0")}.md`, ""), viewedMs: 1000 - i },
    ]),
  );
  await start(page, { memos: many });
  await openQuick(page);
  await expect(rows(page).first().locator(QUICK_NAME)).toHaveText("메모 000.md");
  await expectFound(page, 50);
  // Ten in view and a few on either side: well under the fifty found.
  if (!inPalette) expect(await rows(page).count()).toBeLessThan(30);
  for (let i = 0; i < 45; i++) await input(page).press("ArrowDown");
  const picked = box(page).locator(inPalette ? "[data-focused]" : ".quick-open-row.selected");
  await expect(picked.locator(QUICK_NAME)).toHaveText("메모 045.md");
  await expect(picked).toBeInViewport();
  await expect(input(page)).toHaveAttribute(
    "aria-activedescendant",
    (await picked.getAttribute("id"))!,
  );
  if (!inPalette) await expect(rows(page).filter({ hasText: "메모 000.md" })).toHaveCount(0);
  await input(page).press("Enter");
  await expect(activeTitle(page, 0)).toHaveText("메모 045");
});

test("a press outside the box closes it and gives the keys back", async ({ page }) => {
  await start(page, { memos, session: paneSession([[memoTab("a")]]) });
  await page.locator(".cm-content").click();
  await openQuick(page);
  await input(page).fill("회의");
  // Inside the box: it stays.
  await box(page).click({ position: { x: 4, y: 4 } });
  await expect(box(page)).toHaveCount(1);
  const area = (await pane(page, 0).boundingBox())!;
  await page.mouse.click(area.x + area.width / 2, area.y + area.height - 20);
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(TAB_TITLE)).toHaveText(["가계부"]);
});

test("a window leaving its workspace opens no box", async ({ page }) => {
  await start(page, { memos, session: paneSession([[memoTab("a")]]) });
  await page.evaluate(() => window.__tote.backend.requestFlush(77, "switch"));
  await expect.poll(() => page.evaluate(() => window.__tote.app.leaving)).toBe(true);
  await menu(page, "quick-open");
  // Not a wait for nothing: the box is put up in the menu's own call, before it returns.
  expect(await page.locator(MODAL).count()).toBe(0);
});
