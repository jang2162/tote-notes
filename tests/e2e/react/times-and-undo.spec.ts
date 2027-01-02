import type { Page } from "@playwright/test";

import { fakeMemo, type FakeTrashed } from "../../../src/backend/fake";
import { REACT_PARTS } from "../../../src/ui/react-parts";
import {
  menu,
  openWindow,
  paneSession,
  pickMenu,
  start,
  startWindows,
  writesSettled,
} from "../helpers";
import { ACTIVE_TITLE, expect, TAB, test } from "./parts";

// When a memo was written and when a trashed one goes for good, in the lists, and the way back from
// the trash beside the status bar's message.

// The days are those of `NOW` in Korea, wherever this runs.
test.use({ parts: [...REACT_PARTS], timezoneId: "Asia/Seoul" });

const NOW = Date.parse("2027-03-10T01:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const memo = (file: string, ago: number, text = file) =>
  fakeMemo(file, text, { modifiedMs: NOW - ago });
const gone = (file: string, ago: number): FakeTrashed => ({
  ...memo(file, ago + DAY),
  deletedMs: NOW - ago,
});
const tab = (memoId: string) => ({ kind: "memo", memoId });

const row = (page: Page, name: string) => page.locator(".memo-row", { hasText: name });
const whenOf = (page: Page) => page.locator(".memo-row .memo-when");
const trashRows = (page: Page) => page.locator(".trash-row .trash-when");
const status = (page: Page) => page.locator(".status-message");
const undo = (page: Page) => page.getByRole("button", { name: "되돌리기" });
const files = (page: Page) =>
  page.evaluate(() =>
    Object.values(window.__tote.backend.data.memos)
      .map((each) => each.file)
      .sort(),
  );
const trashed = (page: Page) =>
  page.evaluate(() => Object.keys(window.__tote.backend.data.trash ?? {}));

test("a memo says when it was written, or last seen in that order, and the words keep up", async ({
  page,
}) => {
  await page.clock.install({ time: NOW });
  await start(page, {
    memos: {
      a: memo("가.md", 30_000),
      b: { ...memo("나.md", 5 * HOUR), viewedMs: NOW - 2 * MIN },
      c: memo("다.md", 3 * DAY),
      d: memo("라.md", 9 * DAY),
    },
  });
  await expect(whenOf(page)).toHaveText(["방금", "5시간 전", "3일 전", "3월 1일"]);
  await expect(row(page, "나").locator(".memo-when")).toHaveAttribute("title", /^수정: 오늘 \d\d:/);
  const first = await row(page, "가").elementHandle();
  await page.clock.fastForward(3 * MIN);
  await expect(whenOf(page).first()).toHaveText("3분 전");
  // The same row: one drawn anew under a press would lose the click.
  expect(await first!.evaluate((el) => el.isConnected)).toBe(true);

  await page.evaluate(() => window.__tote.backend.patchSettings({ sidebarSort: "viewed-desc" }));
  await expect(row(page, "나").locator(".memo-when")).toHaveText("5분 전");
  await expect(row(page, "나").locator(".memo-when")).toHaveAttribute("title", /^조회: /);
});

test("a long name gives way to the time, in the widest and the narrowest sidebar", async ({
  page,
}) => {
  await page.clock.install({ time: NOW });
  await start(page, {
    memos: {
      a: memo("집 앞 화분 물 주는 순서와 비료 섞는 방법을 적은 아주 긴 이름.md", 20 * HOUR),
    },
  });
  for (const width of [200, 240, 400]) {
    await page.evaluate((to) => {
      const drag = window.__tote.app as unknown as { keepSidebarWidth(width: number): void };
      drag.keepSidebarWidth(to);
    }, width);
    await expect(whenOf(page)).toHaveText("20시간 전");
    const [whole, when, ext] = await Promise.all(
      [".memo-row", ".memo-when", ".memo-ext"].map(
        async (part) => (await page.locator(part).first().boundingBox())!,
      ),
    );
    expect(when.x + when.width).toBeLessThanOrEqual(whole.x + whole.width);
    expect(ext.x + ext.width).toBeLessThanOrEqual(when.x);
    expect(
      await page.locator(".memo-when").evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
});

test("a trashed memo says how long it stays, by the setting there is now", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await start(page, {
    memos: {},
    trash: { a: gone("가.md", 2 * HOUR), b: gone("나.md", 9 * DAY), c: gone("다.md", 59.5 * DAY) },
  });
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  await expect(trashRows(page)).toHaveText([
    "2시간 전 · 59일 뒤 영구 삭제",
    "3월 1일 · 51일 뒤 영구 삭제",
    "1월 9일 · 곧 영구 삭제",
  ]);
  await expect(trashRows(page).first()).toHaveAttribute("title", /^2027-03-\d\d \d\d:\d\d$/);
  await page.evaluate(() => window.__tote.backend.patchSettings({ trashRetentionDays: 30 }));
  await expect(trashRows(page).nth(1)).toHaveText("3월 1일 · 21일 뒤 영구 삭제");
  await page.clock.fastForward(HOUR);
  await expect(trashRows(page).first()).toHaveText("3시간 전 · 29일 뒤 영구 삭제");
  await page.evaluate(() => window.__tote.backend.patchSettings({ trashRetentionDays: null }));
  await expect(trashRows(page)).toHaveText(["3시간 전", "3월 1일", "1월 9일"]);
});

test("되돌리기 brings the memo just trashed back, in the tab it had", async ({ page }) => {
  await start(page, {
    memos: { a: memo("가.md", HOUR, "첫째"), b: memo("나.md", DAY, "둘째") },
    session: paneSession([[tab("a"), tab("b")]]),
  });
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("가");
  await pickMenu(page, "trash");
  await row(page, "가").click({ button: "right" });
  await expect(status(page)).toHaveText("‘가’ 메모를 휴지통으로 이동했습니다");
  await expect(page.locator(TAB)).toHaveCount(1);
  // ⌘Z is the editor's: it does not undo this.
  await page.locator(".cm-content").click();
  await page.keyboard.press("Meta+z");
  expect(await trashed(page)).toEqual(["a"]);
  await undo(page).click();
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("가");
  await expect(page.locator(".cm-content")).toHaveText("첫째");
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(undo(page)).toHaveCount(0);
  await expect(status(page)).toHaveText("");
  expect(await trashed(page)).toEqual([]);
});

test("several go and come back together, and only those", async ({ page }) => {
  await start(page, {
    memos: { a: memo("가.md", 1), b: memo("나.md", 2), c: memo("다.md", 3), d: memo("라.md", 4) },
  });
  await row(page, "라").click({ modifiers: ["Meta"] });
  await page.keyboard.press("Meta+Backspace");
  await expect(status(page)).toHaveText("‘라’ 메모를 휴지통으로 이동했습니다");
  // With the row that came into its place, which is picked now.
  await row(page, "가").click({ modifiers: ["Meta"] });
  await page.keyboard.press("Meta+Backspace");
  await expect(status(page)).toHaveText("2개를 휴지통으로 이동했습니다");
  expect(await files(page)).toEqual(["나.md"]);
  await undo(page).click();
  await expect(page.locator(".memo-row")).toHaveCount(3);
  expect(await trashed(page)).toEqual(["d"]);
  // No tab opened for any of them.
  await expect(page.locator(TAB)).toHaveCount(0);
});

test("a memo whose name was taken meanwhile comes back under another, and that is said", async ({
  page,
}) => {
  await start(page, { memos: { a: memo("가.md", HOUR, "먼저") }, popupMenuPick: "trash" });
  await row(page, "가").click({ button: "right" });
  await expect(undo(page)).toBeVisible();
  await page.evaluate(() =>
    window.__tote.backend.importMemo("가.md", new TextEncoder().encode("나중")),
  );
  await undo(page).click();
  await expect(status(page)).toHaveText("이름이 같은 메모가 있어 ‘가 2’ 이름으로 복원했습니다");
  expect(await files(page)).toEqual(["가 2.md", "가.md"]);
});

test("되돌리기 leaves what has left the trash since, or is there by another sending", async ({
  page,
}) => {
  await start(page, { memos: { a: memo("가.md", HOUR) }, popupMenuPick: "trash" });
  await row(page, "가").click({ button: "right" });
  await expect(undo(page)).toBeVisible();
  await page.evaluate(() => window.__tote.backend.purgeTrashed("a"));
  await undo(page).click();
  await expect(status(page)).toHaveText("휴지통에 없어 되돌리지 못했습니다");
  await expect(undo(page)).toHaveCount(0);
});

test("the next message takes the button with it", async ({ page }) => {
  await start(page, {
    memos: { a: memo("가.md", HOUR), b: memo("나.md", DAY) },
    popupMenuPick: "trash",
  });
  await row(page, "가").click({ button: "right" });
  await expect(undo(page)).toBeVisible();
  await menu(page, "versions");
  await expect(status(page)).not.toHaveText(/휴지통/);
  await expect(undo(page)).toHaveCount(0);
});

test("a memo another window had open is undone from the window that sent it", async ({
  context,
}) => {
  const first = await startWindows(context, {
    memos: { a: memo("가.md", HOUR, "첫째"), b: memo("나.md", DAY, "둘째") },
  });
  const second = await openWindow(context, "ws-2");
  await row(second, "가").click();
  await expect(second.locator(ACTIVE_TITLE)).toHaveText("가");
  // The session of the tab just opened goes out first: later, it could land over the trashing.
  await writesSettled(second);
  await pickMenu(first, "trash");
  await row(first, "가").click({ button: "right" });
  await expect(second.locator(TAB)).toHaveCount(0);
  await expect(status(first)).toHaveText("‘가’ 메모를 휴지통으로 이동했습니다");
  await expect(undo(second)).toHaveCount(0);
  await undo(first).click();
  await expect(row(first, "가")).toBeVisible();
  await expect(row(second, "가")).toBeVisible();
  expect(await trashed(first)).toEqual([]);
});

test("‹ leaves the workspace search for the memo list", async ({ page }) => {
  await start(page, { memos: { a: memo("가.md", HOUR, "소풍") } });
  await menu(page, "search-workspace");
  const field = page.getByPlaceholder("워크스페이스 검색");
  await field.fill("소풍");
  await expect(page.locator(".search-status")).toContainText("1개");
  await page.getByRole("button", { name: "메모 목록" }).click();
  await expect(field).toBeHidden();
  await expect(page.locator(".memo-listbox")).toBeFocused();

  // Over the editor in a narrow window it is still a way to the list, not out of it.
  await page.setViewportSize({ width: 480, height: 640 });
  await expect(page.locator(".sidebar")).toBeHidden();
  await menu(page, "search-workspace");
  await page.getByRole("button", { name: "메모 목록" }).click();
  await expect(row(page, "가")).toBeVisible();
});

test("a workspace without a memo says how to start, with the keys there are", async ({ page }) => {
  await start(page, { memos: {} });
  const empty = page.locator(".editor-placeholder");
  await expect(empty).toContainText("메모가 없습니다");
  await expect(empty).toContainText(
    "적는 대로 저장됩니다. 다른 앱을 쓸 때는 ⌃⌥N 단축키로 바로 적습니다.",
  );
  await page.evaluate(() =>
    window.__tote.backend.patchSettings({ globalShortcuts: { "quick-note": null } } as never),
  );
  await expect(empty).not.toContainText("단축키로");
  await expect(empty).toContainText("적는 대로 저장됩니다.");
  // With a memo there, only that none is open.
  await empty.getByRole("button", { name: "새 메모" }).click();
  await page.keyboard.insertText("가");
  await menu(page, "close-tab");
  await expect(page.locator(".memo-row")).toHaveCount(1);
  await expect(empty).toContainText("열린 메모가 없습니다");
  await expect(empty).not.toContainText("적는 대로");
});

test("빠른 열기 says when a memo was last seen, and the menu of a command, at the row's end", async ({
  page,
}) => {
  await page.clock.install({ time: NOW });
  await start(page, {
    memos: {
      a: { ...memo("가.md", 9 * DAY), viewedMs: NOW - 5 * MIN },
      b: memo("나.md", 2 * DAY),
    },
  });
  await menu(page, "quick-open");
  const options = page.getByRole("dialog", { name: "빠른 열기" }).getByRole("menuitem");
  await expect(options).toHaveText(["가.md5분 전", "나.md2일 전"]);
  await page.keyboard.insertText(">탭 닫기");
  await expect(options.first()).toContainText("파일");
  const [end, whole] = await Promise.all([
    options.first().getByText("파일", { exact: true }).boundingBox(),
    options.first().boundingBox(),
  ]);
  expect(end!.x).toBeGreaterThan(whole!.x + whole!.width / 2);
});

test("the fold marks stand beside their line's number, at any size and on a wrapped line", async ({
  page,
}) => {
  await page.setViewportSize({ width: 700, height: 600 });
  await start(page, {
    memos: { a: memo("가.md", HOUR, `# 첫째\n\n글\n\n## ${"아주 긴 제목 ".repeat(20)}\n\n글`) },
    session: paneSession([[tab("a")]]),
  });
  // Not the one CodeMirror keeps out of sight for the gutter's width.
  const marks = page.locator(".cm-foldGutter svg").filter({ visible: true });
  await expect(marks).toHaveCount(2);
  for (const size of [11, 14, 24]) {
    await page.evaluate(
      (editorFontSize) => window.__tote.backend.patchSettings({ editorFontSize }),
      size,
    );
    await expect
      .poll(() => page.locator(".cm-content").evaluate((el) => getComputedStyle(el).fontSize))
      .toBe(`${size}px`);
    const offsets = await page.evaluate(() => {
      const middle = (box: DOMRect) => box.top + box.height / 2;
      return [1, 5].map((line, at) => {
        const mark = [...document.querySelectorAll(".cm-foldGutter svg")].filter((el) =>
          el.checkVisibility({ visibilityProperty: true }),
        )[at];
        const number = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].find(
          (el) => el.textContent === String(line) && el.getBoundingClientRect().height > 0,
        )!;
        const range = document.createRange();
        range.selectNodeContents(number);
        return middle(mark.getBoundingClientRect()) - middle(range.getBoundingClientRect());
      });
    });
    // The text's box is a little taller over the digits than under them.
    for (const offset of offsets) expect(Math.abs(offset), `${size}px`).toBeLessThan(2);
  }
});
