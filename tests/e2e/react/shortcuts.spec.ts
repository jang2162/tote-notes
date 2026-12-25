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

test("a key recorded is saved as the whole map, and 초기화 brings the default back", async ({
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
  await dialog.getByRole("button", { name: "초기화", exact: true }).click();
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

test("a key another command has offers 덮어쓰기, which swaps them in one save", async ({
  page,
}) => {
  const dialog = await startShortcuts(page);
  const patches = await trackPatches(page);
  await record(dialog, "이름 바꾸기", "Meta+N");
  await expect(dialog.getByText("‘새 메모’에서 사용 중입니다")).toBeVisible();
  expect(await patches()).toEqual([]);
  await dialog.getByRole("button", { name: "덮어쓰기", exact: true }).click();
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": null, rename: "CmdOrCtrl+N" });
  await expect(dialog.getByText("에 이미 쓰고 있습니다")).toHaveCount(0);
});

test("fixed keys and global ones are refused, an editor key is saved with a warning", async ({
  page,
}) => {
  const dialog = await startShortcuts(page);
  await record(dialog, "새 메모", "Meta+Q");
  await expect(dialog.getByText(/의 단축키라 변경할 수 없습니다/)).toBeVisible();
  await record(dialog, "새 메모", "Control+Alt+N");
  await expect(dialog.getByText("전역 단축키 ‘빠른 메모’에서 사용 중입니다")).toBeVisible();
  await record(dialog, "빠른 메모", "Meta+N");
  await expect(dialog.getByText("‘새 메모’에서 사용 중입니다")).toBeVisible();
  expect(await savedMap(page)).toEqual({});
  await record(dialog, "새 메모", "Meta+/");
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+/" });
  await expect(
    dialog.getByText("편집기의 toggleComment 단축키는 사용할 수 없게 됩니다"),
  ).toBeVisible();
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
    dialog.getByText("저장하지 못했습니다. 다른 창에서 단축키를 변경했습니다. 다시 시도하세요."),
  ).toBeVisible();
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Shift Command M");
  expect(await savedMap(first)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
  await record(dialog, "저장", "Meta+Shift+K");
  await expect
    .poll(() => savedMap(first))
    .toEqual({ "new-memo": "CmdOrCtrl+Shift+M", save: "CmdOrCtrl+Shift+K" });
});

test("모두 초기화 asks first, and the search finds by name and by key", async ({ page }) => {
  const dialog = await startShortcuts(page, {
    settings: { ...defaultFakeData().settings, shortcuts: { "new-memo": "CmdOrCtrl+Shift+M" } },
  });
  const reset = dialog.getByRole("button", { name: "모두 초기화" });
  await reset.click();
  const question = page.getByRole("dialog", { name: "모든 단축키를 초기화할까요?" });
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  expect(await savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
  await reset.click();
  await question.getByRole("button", { name: "초기화" }).click();
  await expect.poll(() => savedMap(page)).toEqual({});
  await expect(reset).toHaveAttribute("aria-disabled", "true");

  const search = dialog.getByRole("searchbox", { name: "명령 검색" });
  await search.fill("⌘N");
  await expect(keys(dialog, "새 메모")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^저장/ })).toHaveCount(0);
  await search.fill("없는 명령");
  await expect(dialog.getByText("검색 결과가 없습니다")).toBeVisible();
});

const withShortcuts = (shortcuts: Record<string, string | null>): Partial<FakeData> => ({
  settings: { ...defaultFakeData().settings, shortcuts },
});
/** The 초기화 of the row `name`: the label and the button are its own alone. */
const resetButton = (dialog: Locator, name: string) =>
  dialog
    .locator("div")
    .filter({ has: dialog.page().getByText(name, { exact: true }) })
    .filter({ has: dialog.page().getByRole("button", { name: "초기화", exact: true }) })
    .last()
    .getByRole("button", { name: "초기화", exact: true });
const STALE = "저장하지 못했습니다. 다른 창에서 단축키를 변경했습니다. 다시 시도하세요.";

test("초기화 offers 덮어쓰기 for a default another command took on the way", async ({ page }) => {
  const dialog = await startShortcuts(
    page,
    withShortcuts({ "new-memo": null, rename: "CmdOrCtrl+N" }),
  );
  const patches = await trackPatches(page);
  await resetButton(dialog, "새 메모").click();
  await expect(dialog.getByText("‘이름 바꾸기…’에서 사용 중입니다")).toBeVisible();
  expect(await patches()).toEqual([]);
  await dialog.getByRole("button", { name: "덮어쓰기", exact: true }).click();
  // Both are on their defaults again: neither is in the map.
  await expect.poll(() => savedMap(page)).toEqual({});
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Command N");
  await expect(keys(dialog, "이름 바꾸기")).toHaveAccessibleName("이름 바꾸기… 없음");
});

for (const map of <Record<string, string | null>[]>[
  { rename: "CmdOrCtrl+B" },
  { "toggle-sidebar": null, rename: "CmdOrCtrl+B" },
  { "toggle-sidebar": "CmdOrCtrl+Shift+B", rename: "CmdOrCtrl+B" },
]) {
  test(`editing one row leaves the rest of the map as it was: ${JSON.stringify(map)}`, async ({
    page,
  }) => {
    const dialog = await startShortcuts(page, withShortcuts(map));
    await record(dialog, "저장", "Meta+Shift+K");
    await expect.poll(() => savedMap(page)).toEqual({ ...map, save: "CmdOrCtrl+Shift+K" });
    await expect(dialog.getByText(STALE)).toHaveCount(0);
  });
}

test("an entry saved equal to its default does not make a save look stale", async ({ page }) => {
  const dialog = await startShortcuts(page, withShortcuts({ save: "CmdOrCtrl+S", rename: null }));
  await record(dialog, "새 메모", "Meta+Shift+M");
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
  await expect(dialog.getByText(STALE)).toHaveCount(0);
});

test("a save that fails is said under its row, and the same key can be tried again", async ({
  page,
}) => {
  const dialog = await startShortcuts(page);
  await trackPatches(page, 1);
  await record(dialog, "새 메모", "Meta+Shift+M");
  await expect(dialog.getByText("오류: 디스크가 가득 찼습니다")).toBeVisible();
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Command N");
  expect(await savedMap(page)).toEqual({});
  await record(dialog, "새 메모", "Meta+Shift+M");
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+Shift+M" });
  await expect(dialog.getByText("디스크가 가득 찼습니다")).toHaveCount(0);
});

test("모두 초기화 that fails says so and keeps the shortcuts, the global one too", async ({
  page,
}) => {
  const seed = withShortcuts({ "new-memo": "CmdOrCtrl+Shift+M" });
  seed.settings!.globalShortcuts = { "quick-note": null };
  const dialog = await startShortcuts(page, seed);
  const patches = await trackPatches(page, 1);
  const reset = async () => {
    await dialog.getByRole("button", { name: "모두 초기화" }).click();
    await page
      .getByRole("dialog", { name: "모든 단축키를 초기화할까요?" })
      .getByRole("button", { name: "초기화" })
      .click();
  };
  await reset();
  await expect(dialog.getByText("오류: 디스크가 가득 찼습니다")).toBeVisible();
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Shift Command M");
  await reset();
  await expect.poll(() => savedMap(page)).toEqual({});
  await expect(keys(dialog, "빠른 메모")).toHaveAccessibleName("빠른 메모 Control Option N");
  expect((await patches()).at(-1)).toEqual({
    shortcuts: {},
    shortcutsExpected: { "new-memo": "CmdOrCtrl+Shift+M" },
    globalShortcuts: {},
  });
});

test("another window's shortcut ends a recording and is shown; another setting does neither", async ({
  context,
}) => {
  const first = await startWindows(context);
  const [second] = await Promise.all([nextWindow(first), menu(first, "new-window")]);
  const dialog = await openSection(first, "단축키");
  await record(dialog, "새 메모");
  await second.evaluate(() => window.__tote.backend.patchSettings({ themeMode: "dark" }));
  await expect(first.locator("html")).toHaveAttribute("data-appearance", "dark");
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName(/키를 누르세요/);
  expect(await suspendCalls(first)).toEqual([true]);
  await second.evaluate(() =>
    window.__tote.backend.patchSettings({ shortcuts: { save: "CmdOrCtrl+Shift+S" } }),
  );
  await expect(keys(dialog, "저장")).toHaveAccessibleName("저장 Shift Command S");
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Command N");
  await expect.poll(() => suspendCalls(first)).toEqual([true, false]);
});

test("the keys pressed while recording reach nothing else, and its keyup neither", async ({
  page,
}) => {
  const dialog = await startShortcuts(page);
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    // Where the app's own menu keys and the editor would hear them.
    for (const type of ["keydown", "keyup"] as const)
      document.addEventListener(type, (event) => {
        if (!event.defaultPrevented) heard.push(`${type} ${event.code}`);
      });
  });
  const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
  await record(dialog, "이름 바꾸기");
  await page.keyboard.down("KeyN");
  expect((await heard()).filter((each) => each.startsWith("keydown"))).toEqual([]);
  await page.keyboard.up("KeyN");
  await page.keyboard.down("Alt");
  await page.keyboard.down("Space");
  await expect.poll(() => savedMap(page)).toEqual({ rename: "Alt+Space" });
  await page.keyboard.up("Space");
  await page.keyboard.up("Alt");
  // Space let go over the field would press it, and record again.
  await expect(keys(dialog, "이름 바꾸기")).toHaveAccessibleName("이름 바꾸기… Option Space");
  expect(await savedMap(page)).toEqual({ rename: "Alt+Space" });
  expect((await heard()).filter((each) => each.startsWith("keydown"))).toEqual([]);
});

test("a recording ends when the window or the field loses the keys", async ({ page }) => {
  const dialog = await startShortcuts(page);
  await record(dialog, "새 메모");
  // What a window losing the keys sends: the field its blur, then the window's own.
  await page.evaluate(() => {
    const field = document.activeElement!;
    field.dispatchEvent(new FocusEvent("blur"));
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    window.dispatchEvent(new Event("blur"));
  });
  await expect(keys(dialog, "새 메모")).toHaveAccessibleName("새 메모 Command N");
  await expect.poll(() => suspendCalls(page)).toEqual([true, false]);
  await record(dialog, "새 메모");
  await dialog.getByRole("searchbox", { name: "명령 검색" }).focus();
  await expect.poll(() => suspendCalls(page)).toEqual([true, false, true, false]);
  await page.keyboard.type("abc");
  await expect(dialog.getByRole("searchbox", { name: "명령 검색" })).toHaveValue("abc");
});

test("a keypad key is its main-row twin; ⌘keypad ↩ is a key of its own", async ({ page }) => {
  const dialog = await startShortcuts(page, withShortcuts({ rename: "CmdOrCtrl+1" }));
  await record(dialog, "새 메모", "Meta+Numpad1");
  await expect(dialog.getByText("‘이름 바꾸기…’에서 사용 중입니다")).toBeVisible();
  await dialog.getByRole("button", { name: "덮어쓰기", exact: true }).click();
  await expect.poll(() => savedMap(page)).toEqual({ "new-memo": "CmdOrCtrl+1" });
  // The keypad's ＋ is not taken: recording goes on until a key it takes.
  await record(dialog, "저장", "Meta+NumpadAdd");
  await expect(keys(dialog, "저장")).toHaveAccessibleName(/키를 누르세요/);
  await page.keyboard.press("Meta+NumpadEnter");
  await expect
    .poll(() => savedMap(page))
    .toEqual({ "new-memo": "CmdOrCtrl+1", save: "CmdOrCtrl+NumpadEnter" });
});

const savedGlobal = (page: Page) =>
  page.evaluate(() => window.__tote.backend.data.settings.globalShortcuts ?? {});

test("the global key is recorded, cleared and put back, and hides an editor key with a warning", async ({
  page,
}) => {
  const dialog = await startShortcuts(page);
  const patches = await trackPatches(page);
  await record(dialog, "빠른 메모", "Control+Alt+Shift+N");
  await expect.poll(() => savedGlobal(page)).toEqual({ "quick-note": "Ctrl+Alt+Shift+N" });
  expect(await patches()).toEqual([{ globalShortcuts: { "quick-note": "Ctrl+Alt+Shift+N" } }]);
  expect(await suspendCalls(page)).toEqual([true, false]);
  await resetButton(dialog, "빠른 메모").click();
  await expect.poll(() => savedGlobal(page)).toEqual({});
  await record(dialog, "빠른 메모", "Backspace");
  await expect.poll(() => savedGlobal(page)).toEqual({ "quick-note": null });
  await record(dialog, "빠른 메모", "Meta+L");
  await expect.poll(() => savedGlobal(page)).toEqual({ "quick-note": "CmdOrCtrl+L" });
  await expect(
    dialog.getByText("편집기의 selectLine 단축키는 사용할 수 없게 됩니다"),
  ).toBeVisible();
});

test("a global key macOS would not take is said in its row, as a recording ends too", async ({
  page,
}) => {
  const REFUSED = "등록하지 못했습니다. 다른 앱에서 사용 중입니다.";
  const dialog = await startShortcuts(page, { refusedGlobalKeys: ["Ctrl+Alt+N"] });
  await expect(dialog.getByText(REFUSED)).toBeVisible();
  await record(dialog, "빠른 메모", "Control+Alt+Shift+N");
  await expect(dialog.getByText(REFUSED)).toHaveCount(0);
  // Another app took it while the keys were off for a recording.
  await record(dialog, "저장");
  await page.evaluate(() => {
    window.__tote.backend.data.refusedGlobalKeys = ["Ctrl+Alt+Shift+N"];
  });
  await page.keyboard.press("Escape");
  await expect(dialog.getByText(REFUSED)).toBeVisible();
});
