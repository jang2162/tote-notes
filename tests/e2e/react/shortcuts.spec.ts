import type { Locator, Page } from "@playwright/test";

import { defaultFakeData, type FakeData } from "../../../src/backend/fake";
import { menu, nextWindow, start, startWindows } from "../helpers";
import { expect, openSection, section, settingsDialog, test, trackPatches } from "./parts";

// 설정 › 단축키 drawn with React (`ShortcutInput`): what shortcuts.spec.ts and
// global-shortcut.spec.ts hold the plain section to.

const savedMap = (page: Page) =>
  page.evaluate(() => window.__tote.backend.data.settings.shortcuts ?? {});
const suspendCalls = (page: Page) =>
  page.evaluate(() => window.__tote.backend.data.suspendShortcutCalls ?? []);

async function startShortcuts(page: Page, seed: Partial<FakeData> = {}): Promise<Locator> {
  await start(page, seed);
  const dialog = await openSection(page, "단축키");
  await expect(keys(dialog, "새 메모")).toBeVisible();
  return dialog;
}

/** The button that takes command `name`'s keys: named by the command and what it has now. */
const keys = (dialog: Locator, name: string) =>
  dialog.getByRole("button", { name: new RegExp(`^${name}(?! 단축키 지우기)`) }).first();

/** Presses command `name`'s field, waits for it to listen, and presses `accelerator`. */
async function record(dialog: Locator, name: string, accelerator?: string): Promise<void> {
  await keys(dialog, name).click();
  await expect(keys(dialog, name)).toHaveAccessibleName(/키를 누르세요/);
  if (accelerator) await dialog.page().keyboard.press(accelerator);
}

test("a key recorded is saved as the whole map, and 되돌리기 brings the default back", async ({
  page,
}) => {
  const dialog = await startShortcuts(page);
  const patches = await trackPatches(page);
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Command N");
  await record(dialog, "새 메모");
  await expect.poll(() => suspendCalls(page)).toEqual([true]);
  await page.keyboard.press("Meta+Shift+M");
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
  expect(await suspendCalls(page)).toEqual([true, false]);
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Shift Command M");
  await expect(dialog.getByText("기본값 ⌘N")).toBeVisible();
  expect(await patches()).toEqual([
    { shortcuts: { "new-memo": "CmdOrCtrl+Shift+M" }, shortcutsExpected: {} },
  ]);
  await dialog.getByRole("button", { name: "되돌리기" }).click();
  await expect.poll(() => savedMap(page)).toEqual({});
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Command N");
});

test("the Korean input method leaves the key the same", async ({ page }) => {
  const dialog = await startShortcuts(page);
  await record(dialog, "새 메모");
  // ⌘⇧ㅡ, as the 2-set layout sends M: `key` is the letter it types, `code` the key itself.
  await page.evaluate(() =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ㅡ",
        code: "KeyM",
        metaKey: true,
        shiftKey: true,
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
});

test("Backspace clears a shortcut, a letter alone is not one, and Esc calls the recording off alone", async ({
  page,
}) => {
  const dialog = await startShortcuts(page);
  await record(dialog, "저장", "Backspace");
  await expect.poll(() => savedMap(page)).toEqual({ save: null });
  await expect(keys(dialog, "저장")).toHaveAccessibleName("저장 없음");
  await record(dialog, "새 메모", "n");
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName(/키를 누르세요/);
  await page.keyboard.press("Escape");
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Command N");
  await expect(settingsDialog(page)).toBeVisible();
  expect(await savedMap(page)).toEqual({ save: null });
});

test("a key another command has offers 바꾸기, which swaps them in one save", async ({ page }) => {
  const dialog = await startShortcuts(page);
  const patches = await trackPatches(page);
  await record(dialog, "이름 바꾸기", "Meta+N");
  await expect(dialog.getByText("새 메모 에 이미 쓰고 있습니다")).toBeVisible();
  expect(await patches()).toEqual([]);
  await dialog.getByRole("button", { name: "바꾸기", exact: true }).click();
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": null, rename: "CmdOrCtrl+N" });
  await expect(dialog.getByText("에 이미 쓰고 있습니다")).toHaveCount(0);
});

test("fixed keys and global ones are refused, an editor key is saved with a warning", async ({
  page,
}) => {
  const dialog = await startShortcuts(page);
  await record(dialog, "새 메모", "Meta+Q");
  await expect(dialog.getByText(/에 고정된 단축키입니다/)).toBeVisible();
  await record(dialog, "새 메모", "Control+Alt+N");
  await expect(dialog.getByText("전역 단축키 빠른 메모 에 쓰고 있습니다")).toBeVisible();
  await record(dialog, "빠른 메모", "Meta+N");
  await expect(dialog.getByText("새 메모 에 쓰고 있는 단축키입니다")).toBeVisible();
  expect(await savedMap(page)).toEqual({});
  await record(dialog, "새 메모", "Meta+/");
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+/" });
  await expect(dialog.getByText("파일 · 편집기의 toggleComment 을 가립니다")).toBeVisible();
});

test("the keys come back however a recording ends", async ({ page }) => {
  const dialog = await startShortcuts(page);
  const ended = async (times: number) =>
    expect
      .poll(() => suspendCalls(page))
      .toEqual(Array.from({ length: times * 2 }, (_, index) => index % 2 === 0));
  await record(dialog, "새 메모");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await ended(1);
  await record(dialog, "새 메모");
  await record(dialog, "저장");
  await dialog.getByRole("heading", { name: "설정", exact: true }).click();
  await ended(3);
  await record(dialog, "저장");
  await section(dialog, "일반");
  await ended(4);
  await section(dialog, "단축키");
  await record(dialog, "저장");
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await ended(5);
  expect(await savedMap(page)).toEqual({});
});

test("a save made from a table out of date is refused, says so, and the next one goes through", async ({
  context,
}) => {
  const first = await startWindows(context);
  const [second] = await Promise.all([nextWindow(first), menu(first, "new-window")]);
  const dialog = await openSection(second, "단축키");
  await expect(keys(dialog, "새 메모")).toBeVisible();
  // Window 2 does not hear of window 1's save.
  await second.evaluate(() => {
    const backend = window.__tote.backend;
    backend.shortcutTable = () => new Promise(() => {});
  });
  await first.evaluate(() =>
    window.__tote.backend.patchSettings({ shortcuts: { "new-memo": "CmdOrCtrl+Shift+M" } }),
  );
  await expect.poll(() => savedMap(first)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
  await second.evaluate(() => {
    delete (window.__tote.backend as { shortcutTable?: unknown }).shortcutTable;
  });
  await record(dialog, "저장", "Meta+Shift+K");
  await expect(
    dialog.getByText("다른 창에서 단축키가 바뀌어 다시 읽었습니다. 다시 해 주세요"),
  ).toBeVisible();
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Shift Command M");
  expect(await savedMap(first)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
  await record(dialog, "저장", "Meta+Shift+K");
  await expect
    .poll(() => savedMap(first))
    .toEqual({ "new-memo": "CmdOrCtrl+Shift+M", save: "CmdOrCtrl+Shift+K" });
});

test("모두 기본값으로 asks first, and the search finds by name and by key", async ({ page }) => {
  const dialog = await startShortcuts(page, {
    settings: { ...defaultFakeData().settings, shortcuts: { "new-memo": "CmdOrCtrl+Shift+M" } },
  });
  const reset = dialog.getByRole("button", { name: "모두 기본값으로" });
  await reset.click();
  const question = page.getByRole("dialog", { name: "모든 단축키를 기본값으로 되돌릴까요?" });
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  expect(await savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
  await reset.click();
  await question.getByRole("button", { name: "되돌리기" }).click();
  await expect.poll(() => savedMap(page)).toEqual({});
  await expect(reset).toHaveAttribute("aria-disabled", "true");

  const search = dialog.getByRole("searchbox", { name: "명령 검색" });
  await search.fill("⌘N");
  await expect(keys(dialog, "새 메모")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^저장/ })).toHaveCount(0);
  await search.fill("없는 명령");
  await expect(dialog.getByText("맞는 명령이 없습니다")).toBeVisible();
});
