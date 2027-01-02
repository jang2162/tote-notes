import type { Locator, Page } from "@playwright/test";

import { fakeFile, fakeMemo } from "../../../src/backend/fake";
import { centre, dragOut, menu, paneSession, quietErrors, start } from "../helpers";
import { expect, test } from "./parts";

// The tab bar drawn with `DocTabList` (src/ui-react/tab-bar.tsx). The rest of what the plain bar's
// specs hold it to was run against it with their selectors rewritten (react design spec 「e2e」).

const memos = {
  a: fakeMemo("가.md", "첫째", { modifiedMs: 4 }),
  b: fakeMemo("나나.md", "둘째", { modifiedMs: 3 }),
  c: fakeMemo("다다다.md", "셋째", { modifiedMs: 2 }),
  d: fakeMemo("라.md", "넷째", { modifiedMs: 1 }),
};
const memo = (memoId: string) => ({ kind: "memo", memoId });
const three = () => paneSession([[memo("a"), memo("b"), memo("c")]]);

const bar = (page: Page, pane = 0) => page.getByRole("tablist", { name: "열린 문서" }).nth(pane);
const tabs = (page: Page, pane = 0) => bar(page, pane).getByRole("tab");
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name: new RegExp(`^${name}`), exact: false });
const active = (page: Page, pane = 0) => bar(page, pane).getByRole("tab", { selected: true });
const editor = (page: Page, pane = 0) => page.locator(".pane").nth(pane).locator(".cm-content");

/** Drags `from` to a point and holds it there, unless `drop`. */
async function drag(page: Page, from: Locator, to: { x: number; y: number }, drop = true) {
  const at = await centre(from);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  if (drop) await page.mouse.up();
}

test("a press picks the tab at once and leaves the keys in the editor", async ({ page }) => {
  await start(page, { memos, session: three() });
  await expect(tabs(page)).toHaveText(["가", "나나", "다다다"]);
  await editor(page).click();
  const at = await centre(tab(page, "나나"));
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  // Not only once it is let go.
  await expect(active(page)).toHaveText("나나");
  await page.mouse.up();
  await expect(editor(page)).toHaveText("둘째");
  await expect(editor(page)).toBeFocused();
  // The active tab again: the part would take the keys, and ⌫ there would close the memo.
  await tab(page, "나나").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await expect(tabs(page)).toHaveCount(3);
  await expect(editor(page)).toHaveText("둘");
});

test("a press on the middle of a tab with a one-letter name picks it", async ({ page }) => {
  await start(page, { memos, session: three() });
  await tab(page, "나나").click();
  const { x, y } = await centre(tab(page, "가"));
  await page.mouse.click(x, y);
  await expect(active(page)).toHaveText("가");
  await expect(tabs(page)).toHaveText(["가", "나나", "다다다"]);
});

test("a syllable being composed lands in the tab it was typed in", async ({ page }) => {
  await start(page, { memos, session: three() });
  await editor(page).click();
  await page.keyboard.press("End");
  await page.evaluate(() => {
    const view = window.__tote.app.view;
    const send = (type: string, data: string) =>
      view.contentDOM.dispatchEvent(new CompositionEvent(type, { data, bubbles: true }));
    send("compositionstart", "");
    send("compositionupdate", "한");
    document.execCommand("insertText", false, "한");
  });
  await tab(page, "나나").click();
  await expect(editor(page)).toHaveText("둘째");
  await tab(page, "가").click();
  await expect(editor(page)).toHaveText("첫째한");
});

test("the close button, the middle button and Delete on a tab close it", async ({ page }) => {
  await start(page, { memos, session: paneSession([Object.keys(memos).map(memo)]) });
  await editor(page).click();
  await page.getByRole("button", { name: "나나 탭 닫기" }).click();
  await expect(tabs(page)).toHaveText(["가", "다다다", "라"]);
  await expect(editor(page)).toBeFocused();
  await tab(page, "다다다").click({ button: "middle" });
  await expect(tabs(page)).toHaveText(["가", "라"]);
  await expect(active(page)).toHaveText("가");
  await tab(page, "라").focus();
  await page.keyboard.press("Delete");
  await expect(tabs(page)).toHaveText(["가"]);
});

test("the arrows walk the tabs without opening them, and Enter opens one", async ({ page }) => {
  await start(page, { memos, session: three() });
  await active(page).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "다다다")).toBeFocused();
  await expect(active(page)).toHaveText("가");
  await page.keyboard.press("Enter");
  await expect(active(page)).toHaveText("다다다");
  await expect(editor(page)).toHaveText("셋째");
  await expect(editor(page)).toBeFocused();
});

test("an accessibility press picks the tab, and its button closes it", async ({ page }) => {
  await start(page, { memos, session: three() });
  await tab(page, "나나").evaluate((el: HTMLElement) => el.click());
  await expect(active(page)).toHaveText("나나");
  await page
    .getByRole("button", { name: "다다다 탭 닫기" })
    .evaluate((el: HTMLElement) => el.click());
  await expect(tabs(page)).toHaveText(["가", "나나"]);
});

test("a tab dragged in its bar shows the order it would leave, and is dropped into it", async ({
  page,
}) => {
  await start(page, { memos, session: three() });
  const lefts = () =>
    tabs(page).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
  const before = await lefts();
  const [, second] = before;
  const over = await centre(tab(page, "다다다"));
  await drag(page, tab(page, "가"), { x: over.x + 30, y: over.y }, false);
  // The tab passed has stepped aside.
  await expect.poll(async () => (await lefts())[1]).toBeLessThan(second);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  // All of them back, the dragged one too: it slides, and the next press is where it stands.
  await expect.poll(lefts).toEqual(before);
  await expect(tabs(page)).toHaveText(["가", "나나", "다다다"]);
  await drag(page, tab(page, "가"), { x: over.x + 30, y: over.y });
  await expect(tabs(page)).toHaveText(["나나", "다다다", "가"]);
  await expect(active(page)).toHaveText("가");
});

test("a tab is dragged to another pane, to an edge that splits, and out of the window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await start(page, {
    memos,
    session: paneSession([
      [memo("a"), memo("b")],
      [memo("c"), memo("d")],
    ]),
  });
  await expect(tabs(page, 1)).toHaveText(["다다다", "라"]);
  const last = await centre(tab(page, "라"));
  await drag(page, tab(page, "나나"), { x: last.x + 60, y: last.y });
  await expect(tabs(page, 1)).toHaveText(["다다다", "라", "나나"]);
  await expect(editor(page, 1)).toHaveText("둘째");
  await expect(editor(page, 1)).toBeFocused();

  await drag(page, tab(page, "나나"), { x: last.x + 60, y: 620 });
  await expect(page.locator(".pane")).toHaveCount(3);

  await dragOut(page, tab(page, "라"));
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.tornOff?.length))
    .toBeGreaterThan(0);
  await expect(tab(page, "라")).toHaveCount(0);
});

test("an unsaved file, a failed save and a trashed memo say so on their tabs", async ({ page }) => {
  await quietErrors(page, "꽉");
  await start(page, {
    memos,
    trash: { z: { ...fakeMemo("버린 것.md", "옛글"), deletedMs: 1 } },
    files: { "/x/바깥.txt": fakeFile("밖") },
    picks: ["/x/바깥.txt"],
  });
  await menu(page, "open-file");
  await expect(editor(page)).toHaveText("밖");
  await editor(page).click();
  await page.keyboard.type("더");
  await expect(tab(page, "바깥").getByRole("img", { name: "저장 안 됨" })).toBeVisible();

  await page.locator(".memo-row", { hasText: "가" }).first().click();
  await expect(editor(page)).toHaveText("첫째");
  await page.evaluate(() => {
    window.__tote.backend.writeMemo = () => Promise.reject(new Error("꽉 찼습니다"));
  });
  await editor(page).click();
  await page.keyboard.type("더");
  await expect(tab(page, "가")).toContainText("저장 실패");

  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  await page.getByText("버린 것").first().click();
  await expect(tab(page, "버린 것")).toContainText("휴지통");
});

test("a double click on the bar's free space opens a new memo; many tabs scroll to the active one", async ({
  page,
}) => {
  const many = Object.fromEntries(
    Array.from({ length: 14 }, (_, index) => [`m${index}`, fakeMemo(`메모 제목 ${index}.md`, "")]),
  );
  await start(page, { memos: { ...memos, ...many }, session: paneSession([[memo("a")]]) });
  const box = (await bar(page).boundingBox())!;
  await page.mouse.dblclick(box.x + box.width - 40, box.y + box.height / 2);
  await expect(tabs(page)).toHaveCount(2);
  for (let index = 0; index < 14; index++)
    await page
      .locator(".memo-row", { hasText: `메모 제목 ${index}` })
      .first()
      .click();
  await expect(active(page)).toBeInViewport({ ratio: 1 });
  expect(await bar(page).evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});
