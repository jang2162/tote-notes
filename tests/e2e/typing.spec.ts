import { expect, test, type Page } from "@playwright/test";

import { fakeMemo } from "../../src/backend/fake";
import { ACTIVE_TITLE, menu, paneSession, start, startWindows } from "./helpers";

// The first characters typed into a line land in the order they were typed. As the first one lands,
// the editor puts its own text in for the browser's, and WebKit goes on typing in front of it until
// its next `selectionchange`, though its selection reads as after it (docs/guides/development.md
// 「`@codemirror/view` 는 패치해서 쓴다」). On a busy computer the second character comes before that
// event: 「장보기」 became 「보기장」. That is a matter of chance, so what is held here is that the
// editor writes the cursor itself, into its own text.

/** The browser's cursor: how far into which text it is. */
const caret = (page: Page) =>
  page.evaluate(() => {
    const { anchorNode, anchorOffset } = getSelection()!;
    return {
      text: anchorNode?.nodeType === Node.TEXT_NODE ? anchorNode.nodeValue : null,
      anchorOffset,
    };
  });

const text = (page: Page) => page.evaluate(() => window.view.state.doc.toString());

async function openEditor(page: Page, doc: string): Promise<void> {
  await page.goto(`/tests/e2e/pages/editor.html?doc=${encodeURIComponent(doc)}`);
  await expect(page.locator(".cm-content")).toBeFocused();
}

/** Types into the memo on show, which has nothing in it, as soon as its editor has the keys. */
async function typeAtOnce(page: Page): Promise<void> {
  await expect(page.locator(".pane.focused .cm-content")).toBeFocused();
  await page.keyboard.insertText("장");
  expect(await caret(page)).toEqual({ text: "장", anchorOffset: 1 });
  await page.keyboard.type("보기");
  await expect(page.locator(".pane.focused .cm-content")).toHaveText("장보기");
}

for (const [name, doc, at] of [
  ["an empty document", "", 0],
  ["an empty line between others", "첫 줄\n\n끝 줄", 4],
] as const)
  test(`the cursor is written after the first character typed in ${name}`, async ({ page }) => {
    await openEditor(page, doc);
    await page.evaluate((anchor) => window.view.dispatch({ selection: { anchor } }), at);
    await page.keyboard.insertText("장");
    expect(await caret(page)).toEqual({ text: "장", anchorOffset: 1 });
    await page.keyboard.type("보기");
    expect(await text(page)).toBe(doc.slice(0, at) + "장보기" + doc.slice(at));
  });

test("a syllable being composed is left alone as the editor draws around it", async ({ page }) => {
  await openEditor(page, " 끝");
  /** Draws the line anew from outside, as another window's change does, and counts the cursors
   * it writes: an input method takes one written under it for the end of the syllable. */
  const drawAnew = () =>
    page.evaluate(() => {
      let written = 0;
      const { collapse } = Selection.prototype;
      Selection.prototype.collapse = function (...args) {
        written++;
        return collapse.apply(this, args);
      };
      window.view.dispatch({ changes: { from: window.view.state.doc.length, insert: "!" } });
      Selection.prototype.collapse = collapse;
      return written;
    });
  await page.evaluate(() => window.ime.start());
  await page.evaluate(() => window.ime.update("자"));
  expect(await drawAnew()).toBe(0);
  await page.evaluate(() => window.ime.update("장"));
  expect(await drawAnew()).toBe(0);
  await page.evaluate(() => window.ime.end("replace"));
  await page.keyboard.type("보기");
  expect(await text(page)).toBe("장보기 끝!!");
});

test.describe("the first character is kept in its place", () => {
  const memos = {
    a: fakeMemo("가.md", "첫째", { modifiedMs: 2 }),
    b: fakeMemo("빈 메모.md", "", { modifiedMs: 1 }),
  };

  test("in a new memo", async ({ page }) => {
    await start(page, { memos });
    await menu(page, "new-memo");
    await typeAtOnce(page);
    await page.keyboard.press("Enter");
    await expect(page.locator(ACTIVE_TITLE)).toHaveText("장보기");
  });

  test("in a memo 빠른 열기 opened", async ({ page }) => {
    await start(page, { memos });
    await menu(page, "quick-open");
    await page.getByRole("dialog", { name: "빠른 열기" }).locator("input").fill("빈");
    await page.keyboard.press("Enter");
    await expect(page.locator(ACTIVE_TITLE)).toHaveText("빈 메모");
    await typeAtOnce(page);
  });

  test("in a memo opened from the list", async ({ page }) => {
    await start(page, { memos });
    await page.locator(".memo-row", { hasText: "빈 메모" }).click();
    await typeAtOnce(page);
  });

  test("in a tab handed over by another window", async ({ context }) => {
    const session = paneSession([[{ kind: "memo", memoId: "b" }]]);
    const first = await startWindows(context, { memos, session });
    await expect(first.locator(ACTIVE_TITLE)).toHaveText("빈 메모");
    const [second] = await Promise.all([
      context.waitForEvent("page"),
      menu(first, "move-tab-to-new-window"),
    ]);
    await expect(second.locator(ACTIVE_TITLE)).toHaveText("빈 메모");
    await typeAtOnce(second);
  });
});
