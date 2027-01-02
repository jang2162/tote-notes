import type { Page } from "@playwright/test";

import { fakeMemo, type FakeData } from "../../../src/backend/fake";
import { menu, openWindow, paneSession, pickMenu, ready, start, startWindows } from "../helpers";
import { ACTIVE_TITLE, expect, TAB, test } from "./parts";

// A window under 640px wide: the sidebar is out of the way, and comes over the editor when asked for.
// What the window keeps of it — collapsed or not, and how wide — is the wide window's alone.

test.use({ parts: ["tabs", "lists", "bars", "dialogs", "sidebar"] });

const NARROW = { width: 480, height: 640 };
const WIDE = { width: 1100, height: 760 };
const memos = {
  a: fakeMemo("가.md", "첫째", { modifiedMs: 3 }),
  b: fakeMemo("나.md", "둘째", { modifiedMs: 2 }),
  c: fakeMemo("다.md", "셋째", { modifiedMs: 1 }),
};
const session = paneSession([[{ kind: "memo", memoId: "a" }]]);
const sidebar = (page: Page) => page.locator(".sidebar");
const editor = (page: Page) => page.locator(".cm-content");
const row = (page: Page, name: string) => page.locator(".memo-row", { hasText: name });
const opener = (page: Page) => page.getByRole("button", { name: "사이드바 펼치기" });
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;
const kept = (page: Page) =>
  page.evaluate(() => {
    const text = window.__tote.backend.data.session;
    const [{ sidebarCollapsed = false, sidebarWidth = null }] = JSON.parse(text ?? "{}").windows;
    return { sidebarCollapsed, sidebarWidth };
  });

async function open(page: Page, patch: Partial<FakeData> = {}): Promise<void> {
  await page.setViewportSize(NARROW);
  await start(page, { memos, session, ...patch });
  await expect(editor(page)).toHaveText("첫째");
}

test("a narrow window is all editor; the sidebar comes over it and goes with the memo picked", async ({
  page,
}) => {
  await open(page);
  await expect(sidebar(page)).toBeHidden();
  const before = await box(page, ".main");
  expect(before).toMatchObject({ x: 0, width: NARROW.width });
  await opener(page).click();
  await expect(sidebar(page)).toBeVisible();
  expect((await box(page, ".sidebar")).width).toBe(300);
  // Nothing under it moves.
  expect(await box(page, ".main")).toEqual(before);
  await row(page, "나").click();
  await expect(sidebar(page)).toBeHidden();
  await expect(editor(page)).toHaveText("둘째");
  await expect(editor(page)).toBeFocused();
});

test("Escape, a press outside and the memo already open put it away, with the keys in the editor", async ({
  page,
}) => {
  await open(page);
  const put = async (away: () => Promise<unknown>) => {
    await menu(page, "toggle-sidebar");
    await expect(page.locator(".memo-row:focus, .memo-pane [role=listbox]:focus")).toBeVisible();
    await away();
    await expect(sidebar(page)).toBeHidden();
    await expect(editor(page)).toBeFocused();
  };
  await put(() => page.keyboard.press("Escape"));
  await put(() => page.mouse.click(NARROW.width - 20, 300));
  await put(() => row(page, "가").click());
  await put(() => page.keyboard.press("Enter"));
  await put(() => menu(page, "toggle-sidebar"));
  // A command on the tabs acts on what it covered.
  await put(() => menu(page, "new-memo"));
  await expect(page.locator(TAB)).toHaveCount(2);
});

test("Escape is the search field's first, and a composition's", async ({ page }) => {
  await open(page);
  await opener(page).click();
  const filter = page.getByRole("searchbox", { name: "메모 검색" });
  await filter.fill("나");
  await expect(page.locator(".memo-row")).toHaveCount(1);
  await filter.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await filter.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
  await expect(sidebar(page)).toBeVisible();
  await filter.press("Escape");
  await expect(filter).toHaveValue("");
  await expect(sidebar(page)).toBeVisible();
  await filter.press("Escape");
  await expect(sidebar(page)).toBeHidden();
});

test("renaming, a row's menu, picking several and the trash leave it open", async ({ page }) => {
  await open(page);
  await opener(page).click();
  await row(page, "나").click({ button: "right" });
  await expect(sidebar(page)).toBeVisible();

  await pickMenu(page, "rename");
  await row(page, "나").click({ button: "right" });
  const rename = page.getByRole("dialog");
  await rename.getByRole("textbox").fill("새 이름.md");
  await page.keyboard.press("Enter");
  await expect(rename).toHaveCount(0);
  await expect(row(page, "새 이름")).toBeVisible();
  // Out of the dialog with Escape: that is the dialog's.
  await row(page, "새 이름").click({ button: "right" });
  await expect(rename).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rename).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();

  await row(page, "가").click({ modifiers: ["Meta"] });
  await row(page, "다").click({ modifiers: ["Meta"] });
  await expect(sidebar(page)).toBeVisible();

  // The open memo's tab closes under it, and the keys stay in the list.
  await pickMenu(page, "trash");
  await row(page, "가").click({ button: "right" });
  await expect(row(page, "가")).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.closest(".cm-editor") !== null)).toBe(
    false,
  );
});

test("the switcher's Escape closes the switcher alone", async ({ page }) => {
  await open(page);
  await menu(page, "open-workspace");
  const items = page.getByRole("menuitemradio");
  await expect(items.first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sidebar(page)).toBeHidden();
});

test("a result of the workspace search puts it away, and so does Escape there", async ({
  page,
}) => {
  await open(page);
  await menu(page, "search-workspace");
  const field = page.getByPlaceholder("워크스페이스 검색");
  await expect(field).toBeFocused();
  await field.fill("둘째");
  await page
    .locator(".search-match, .search-results [role=option], .search-results button")
    .first()
    .click();
  await expect(sidebar(page)).toBeHidden();
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("나");
  await menu(page, "search-workspace");
  await expect(field).toBeFocused();
  await field.press("Escape");
  await expect(sidebar(page)).toBeHidden();
  await expect(editor(page)).toBeFocused();
});

for (const collapsed of [false, true])
  test(`made wide again the window is as it was, ${collapsed ? "collapsed" : "320px wide"}`, async ({
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await start(page, { memos, session });
    await page.evaluate((fold) => {
      const { app } = window.__tote;
      const drag = app as unknown as { keepSidebarWidth(width: number): void };
      drag.keepSidebarWidth(320);
      app.setSidebarCollapsed(fold);
    }, collapsed);
    const wanted = { sidebarCollapsed: collapsed, sidebarWidth: 320 };
    await expect.poll(() => kept(page)).toEqual(wanted);

    await page.setViewportSize(NARROW);
    await expect(sidebar(page)).toBeHidden();
    await opener(page).click();
    await row(page, "나").click();
    await expect(sidebar(page)).toBeHidden();
    await expect
      .poll(async () =>
        JSON.stringify(await page.evaluate(() => window.__tote.backend.data.session)),
      )
      .toContain("b");
    expect(await kept(page)).toEqual(wanted);
    // Started again narrow, and then made wide.
    await page.reload();
    await ready(page);
    await expect(sidebar(page)).toBeHidden();
    expect(await kept(page)).toEqual(wanted);
    await page.setViewportSize(WIDE);
    if (collapsed) await expect(sidebar(page)).toBeHidden();
    else {
      await expect(sidebar(page)).toBeVisible();
      expect((await box(page, ".sidebar")).width).toBe(320);
    }
    expect(await kept(page)).toEqual(wanted);
  });

test("at 640px it is a column, at 639px it is not, and nothing slides at the edge", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await start(page, { memos, session });
  // As once used: a collapse and back leave the slide on.
  await menu(page, "toggle-sidebar");
  await menu(page, "toggle-sidebar");
  await expect(sidebar(page)).toBeVisible();
  for (const [width, x] of [
    [641, 240],
    [640, 240],
    [639, 0],
    [640, 240],
    [639, 0],
    [641, 240],
  ]) {
    await page.setViewportSize({ width, height: 640 });
    // The first frame at that width, not where a slide would end.
    expect(
      await page.evaluate(
        (wide) =>
          new Promise((resolve) => {
            const look = () => {
              if (window.innerWidth !== wide) return requestAnimationFrame(look);
              requestAnimationFrame(() =>
                resolve(Math.round(document.querySelector(".main")!.getBoundingClientRect().x)),
              );
            };
            look();
          }),
        width,
      ),
    ).toBe(x);
  }
});

test("made narrow with the sidebar open over it and then wide, nothing stays held off", async ({
  page,
}) => {
  await open(page);
  await opener(page).click();
  await expect(sidebar(page)).toBeVisible();
  await page.setViewportSize(WIDE);
  await expect(page.locator(".sidebar-scrim")).toBeHidden();
  await editor(page).click();
  await page.keyboard.insertText("!");
  await expect(editor(page)).toContainText("!");
});

test("two windows of different widths keep their own", async ({ context }) => {
  const first = await startWindows(context, { memos });
  await first.setViewportSize(WIDE);
  const second = await openWindow(context, "ws-2");
  await second.setViewportSize(NARROW);
  await expect(sidebar(second)).toBeHidden();
  await expect(sidebar(first)).toBeVisible();
  await opener(second).click();
  await row(second, "나").click();
  await expect(sidebar(second)).toBeHidden();
  await expect(sidebar(first)).toBeVisible();
  await second.setViewportSize(WIDE);
  await expect(sidebar(second)).toBeVisible();
});
