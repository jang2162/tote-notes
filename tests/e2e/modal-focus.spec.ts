import { expect, test, type Page } from "@playwright/test";

import { defaultFakeData, fakeFile, fakeMemo, type FakeTrashed } from "../../src/backend/fake";
import {
  ACTIVE_TAB,
  CONFIRM,
  MODAL,
  MODAL_INPUT,
  TAB,
  dragSidebarTo,
  drawnWithReact,
  expectTab,
  menu,
  plainSettingsOnly,
  start,
} from "./helpers";

// A dialog has the window until it is answered: what `modal()` itself does (inert, Tab, the focus
// given back) is in dialogs.spec.ts; these check it against the app behind it.

const MEMOS = { a: fakeMemo("가.md", "첫째") };

async function openMemo(page: Page): Promise<void> {
  await page.locator(".memo-row", { hasText: "가" }).click();
  await expect(page.locator(".cm-content")).toHaveText("첫째");
  await expect(page.locator(".cm-content")).toBeFocused();
}

const keysInDialog = (page: Page) =>
  page.evaluate((modal) => document.activeElement?.closest(modal) != null, MODAL);

const memoCount = (page: Page) =>
  page.evaluate(() => Object.keys(window.__tote.backend.data.memos).length);

test("Tab in the rename dialog never reaches the editor behind it", async ({ page }) => {
  await start(page, { memos: MEMOS });
  await openMemo(page);
  await menu(page, "rename");
  await expect(page.locator(MODAL_INPUT)).toBeFocused();
  for (const key of ["Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    await expect.poll(() => keysInDialog(page), { message: `after ${key}` }).toBe(true);
    await page.keyboard.type("x");
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(page.locator(".cm-content")).toHaveText("첫째");
  // Cancelled, the keys go to the editor (docs/guides/development.md).
  await expect(page.locator(".cm-content")).toBeFocused();
});

test("menu commands do nothing behind the unsaved-changes question, which is asked once", async ({
  page,
}) => {
  await start(page, { files: { "/x/a.sh": fakeFile("echo hi\n") }, picks: ["/x/a.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toContainText("echo hi");
  await page.keyboard.type("more ");
  await expectTab(page.locator(ACTIVE_TAB), "dirty");
  const memos = await memoCount(page);

  await menu(page, "close-tab");
  await expect(page.locator(MODAL)).toHaveCount(1);
  await menu(page, "close-tab");
  await menu(page, "new-memo");
  await menu(page, "split-pane");
  // 「백업 폴더 열기」 leaves the window alone, and works.
  await menu(page, "reveal-backups");
  await expect.poll(() => page.evaluate(() => window.__tote.backend.data.revealed)).toBe(1);
  // One Escape answers the one question; a second question would still be up.
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeFocused();
  // The same command once the question is answered: its memo is the only new one — the one sent
  // behind the question, begun first, would have been made by now.
  await menu(page, "new-memo");
  await expect(page.locator(TAB)).toHaveCount(2);
  expect(await memoCount(page)).toBe(memos + 1);
  await expect(page.locator(".pane")).toHaveCount(1);
});

test("the menu's undo leaves the memo behind a dialog alone", async ({ page }) => {
  await start(page, { memos: MEMOS });
  await openMemo(page);
  await page.keyboard.type("둘째 ");
  await expect(page.locator(".cm-content")).toHaveText("둘째 첫째");
  await menu(page, "rename");
  await expect(page.locator(MODAL_INPUT)).toBeFocused();
  // The keys on nothing: a press on the dimmed page takes them off the field.
  await page.mouse.click(5, 5);
  // (React's dialog keeps them.)
  if (drawnWithReact("dialogs")) await expect(page.locator(MODAL_INPUT)).toBeFocused();
  else
    await expect
      .poll(() => page.evaluate(() => document.activeElement === document.body))
      .toBe(true);
  await menu(page, "undo");
  await page.locator(MODAL_INPUT).focus();
  await menu(page, "undo");
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(page.locator(".cm-content")).toHaveText("둘째 첫째");
});

test("a dialog leaves the sidebar as it was, collapsed or not", async ({ page }) => {
  await start(page, { memos: MEMOS });
  await openMemo(page);
  const [away, there] = drawnWithReact("dialogs") ? ["aria-hidden", "true"] : ["inert", ""];
  const sidebar = page.locator(".sidebar");
  await menu(page, "rename");
  // React's has all of the page away by one box or by each.
  for (const each of [sidebar, page.locator(".main")])
    await expect(each).toHaveAttribute(away, there);
  // ⌘B behind the dialog does not collapse it.
  await menu(page, "toggle-sidebar");
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(sidebar).not.toHaveAttribute(away);
  await expect(page.locator(".main")).not.toHaveAttribute(away);
  await expect(page.locator("html")).not.toHaveClass(/\bsidebar-collapsed\b/);

  await menu(page, "toggle-sidebar");
  await expect(sidebar).toHaveAttribute("inert", "");
  await menu(page, "rename");
  await expect(page.locator(MODAL_INPUT)).toBeFocused();
  await menu(page, "toggle-sidebar");
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(page.locator(".main")).not.toHaveAttribute("inert");
  await expect(page.locator("html")).toHaveClass(/\bsidebar-collapsed\b/);
  await expect(sidebar).toHaveAttribute("inert", "");
});

test("휴지통 비우기, called off, gives the keys back to its button", async ({ page }) => {
  const trashed = (file: string, deletedMs: number): FakeTrashed => ({
    ...fakeMemo(file, ""),
    deletedMs,
  });
  await start(page, { memos: MEMOS, trash: { b: trashed("나.md", 1) } });
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  const empty = page.getByRole("button", { name: "휴지통 비우기" });
  await empty.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(CONFIRM).getByRole("button", { name: "취소" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(empty).toBeFocused();
});

test("a question over the settings screen holds it off, then gives the keys back to it", async ({
  page,
}) => {
  plainSettingsOnly();
  // A changed shortcut: 「모두 초기화」 has something to ask about.
  await start(page, {
    memos: MEMOS,
    settings: { ...defaultFakeData().settings, shortcuts: { "new-memo": "CmdOrCtrl+Shift+M" } },
  });
  await menu(page, "settings");
  const settings = page.locator(".modal.settings");
  await settings.getByRole("tab", { name: "단축키", exact: true }).click();
  const reset = settings.getByRole("button", { name: "모두 초기화", exact: true });
  await expect(reset).toBeEnabled();
  await reset.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(CONFIRM)).toHaveCount(1);
  await expect(page.locator(".modal-backdrop").first()).toHaveAttribute("inert", "");
  // Another settings screen is not opened over the question either.
  await menu(page, "settings");
  await page.keyboard.press("Escape");
  await expect(page.locator(CONFIRM)).toHaveCount(0);
  await expect(page.locator(MODAL)).toHaveCount(1);
  await expect(page.locator(".modal-backdrop")).not.toHaveAttribute("inert");
  await expect(reset).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
});

// A press on a button takes the keys off whatever had them (WebKit), so a dialog it opens has
// nothing to give them back to: they go to the focused pane, or stay with a dialog left open.
const TRASH = { b: { ...fakeMemo("나.md", ""), deletedMs: 1 } satisfies FakeTrashed };

test("휴지통 비우기 pressed with the mouse and called off gives the keys to the editor", async ({
  page,
}) => {
  await start(page, { memos: MEMOS, trash: TRASH });
  await openMemo(page);
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  await page.getByRole("button", { name: "휴지통 비우기" }).click();
  await expect(page.locator(CONFIRM)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.type("x");
  await expect(page.locator(".cm-content")).toContainText("x");
});

test("with no tab open, a dialog with nothing to give the keys back to gives them to the pane", async ({
  page,
}) => {
  await start(page, { memos: MEMOS, trash: TRASH });
  await expect(page.locator(TAB)).toHaveCount(0);
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  await page.getByRole("button", { name: "휴지통 비우기" }).click();
  await expect(page.locator(CONFIRM)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(page.locator(".pane")).toBeFocused();
});

test("a purge asked for with the keys on nothing gives them to the editor once it is done", async ({
  page,
}) => {
  await start(page, { memos: MEMOS, trash: TRASH });
  await openMemo(page);
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  // As the row's context menu leaves it: the press took the keys off the editor.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    void window.__tote.app.purgeTrashed("b");
  });
  await page.locator(CONFIRM).getByRole("button", { name: "영구 삭제" }).click();
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__tote.backend.data.trash?.b)).toBeUndefined();
  await expect(page.locator(".cm-content")).toBeFocused();
});

test("a question over the settings screen opened with the mouse gives the keys back to it", async ({
  page,
}) => {
  plainSettingsOnly();
  await start(page, {
    memos: MEMOS,
    settings: { ...defaultFakeData().settings, shortcuts: { "new-memo": "CmdOrCtrl+Shift+M" } },
  });
  await openMemo(page);
  await menu(page, "settings");
  const settings = page.locator(".modal.settings");
  await settings.getByRole("tab", { name: "단축키", exact: true }).click();
  await settings.getByRole("button", { name: "모두 초기화", exact: true }).click();
  await expect(page.locator(CONFIRM)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(CONFIRM)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest(".modal.settings") != null))
    .toBe(true);
});

test("a dialog whose opener has left the page gives the keys to the editor", async ({ page }) => {
  await start(page, { memos: MEMOS, trash: TRASH });
  await openMemo(page);
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  const empty = page
    .getByRole("navigation", { includeHidden: true })
    .getByRole("button", { name: "휴지통 비우기", includeHidden: true });
  await empty.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(CONFIRM)).toHaveCount(1);
  // What opened it goes while it is up, as a row another window removes does.
  await empty.evaluate((button) => button.remove());
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeFocused();
});

/** An external file with edits in its tab: closing it asks 「저장할까요?」. */
async function editedFile(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 720 });
  await start(page, { files: { "/x/a.sh": fakeFile("echo hi\n") }, picks: ["/x/a.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toContainText("echo hi");
  await page.keyboard.type("more ");
  await expectTab(page.locator(ACTIVE_TAB), "dirty");
}

const collapsed = (page: Page) =>
  page.evaluate(() => document.documentElement.classList.contains("sidebar-collapsed"));
const sidebarInert = (page: Page) =>
  page.locator(".sidebar").evaluate((el) => (el as HTMLElement).inert);

test("a drag of the sidebar's grip ends as a dialog opens, so it cannot collapse the sidebar behind it", async ({
  page,
}) => {
  await editedFile(page);
  await dragSidebarTo(page, 300, { release: false });
  await menu(page, "close-tab");
  await expect(page.locator(MODAL)).toHaveCount(1);
  // On below 150px, where the drag would collapse the sidebar.
  await page.mouse.move(100, 360, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  expect({ collapsed: await collapsed(page), inert: await sidebarInert(page) }).toEqual({
    collapsed: false,
    inert: false,
  });
});

test("a drag of the sidebar's grip that collapsed it ends as a dialog opens, and cannot bring it back behind it", async ({
  page,
}) => {
  await editedFile(page);
  await dragSidebarTo(page, 100, { release: false });
  await expect.poll(() => collapsed(page)).toBe(true);
  await menu(page, "close-tab");
  await expect(page.locator(MODAL)).toHaveCount(1);
  // Back over 150px, where the drag would bring the sidebar back.
  await page.mouse.move(300, 360, { steps: 4 });
  expect({ collapsed: await collapsed(page), inert: await sidebarInert(page) }).toEqual({
    collapsed: true,
    inert: true,
  });
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await expect(page.locator(MODAL)).toHaveCount(0);
  expect({ collapsed: await collapsed(page), inert: await sidebarInert(page) }).toEqual({
    collapsed: true,
    inert: true,
  });
});
