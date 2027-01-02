import { expect, test, type Locator, type Page } from "@playwright/test";

import { fakeFile, fakeMemo } from "../../src/backend/fake";
import {
  ACTIVE_TAB,
  composeThen,
  expectTab,
  HANGUL_PATHS,
  memoWrites,
  menu,
  openWindow,
  paneSession,
  ready,
  start,
  startWindows,
  TAB,
  writesSettled,
} from "./helpers";

// The two answers to 「다른 앱에서 이 파일을 변경했습니다」 in the editor itself: whichever is picked,
// ⌘Z has the text it went over. What the tab does with the files is in src/app/docs.test.ts.

const TAKE = "파일 버전 사용";
const KEEP = "내 변경 사항 사용";

const editor = (page: Page | Locator) => page.locator(".cm-content");
const answer = (page: Page | Locator, name: string) =>
  page.locator(".banner").getByRole("button", { name });
const memoText = (page: Page, id: string) =>
  page.evaluate((memo) => window.__tote.backend.memoText(memo), id);

/** Types `typed` at the end of the memo `id` the focused pane shows, and another app writes `theirs`
 * and is heard, in one go: before the save's timer, whatever the load. */
function typeAndChangeElsewhere(
  page: Page,
  id: string,
  typed: string,
  theirs: string,
): Promise<void> {
  return page.evaluate(
    ([memo, insert, data]) => {
      const { app, backend } = window.__tote;
      const end = app.view.state.doc.length;
      app.view.dispatch({
        changes: { from: end, insert },
        selection: { anchor: end + insert.length },
        userEvent: "input.type",
      });
      Object.assign(backend.data.memos[memo], { data, modifiedMs: 900 });
      backend.outside({ kind: "workspace", changes: [{ kind: "modified", id: memo }] });
    },
    [id, typed, fakeFile(theirs)] as const,
  );
}

const memoTab = (memoId: string) => ({ kind: "memo", memoId });
const memos = {
  a: fakeMemo("가.md", "첫째", { modifiedMs: 2 }),
  b: fakeMemo("나.md", "둘째", { modifiedMs: 1 }),
};

for (const path of HANGUL_PATHS)
  for (const pick of [TAKE, KEEP])
    test(`a syllable still being typed is whole: ${path}, then ${pick}`, async ({ page }) => {
      await start(page, {
        memos: { a: fakeMemo("가.md", "") },
        session: paneSession([[memoTab("a")]]),
      });
      await editor(page).focus();
      await typeAndChangeElsewhere(page, "a", "안", "다른 앱");
      await answer(page, pick).evaluate((button) => button.setAttribute("data-pressed", ""));
      expect(await composeThen(page, path, { press: "[data-pressed]" })).toBe("안녕");
      await expect(page.locator(".banner")).toBeHidden();
      await writesSettled(page);
      // The composition is over, or the editor would leave the keys that follow, ⌘Z too, to it.
      if (path !== "composed, never ended") {
        expect(await page.evaluate(() => window.__tote.app.view.composing)).toBe(false);
        await expect(editor(page)).toBeFocused();
      }
      if (pick === TAKE) {
        await expect(editor(page)).toHaveText("다른 앱");
        expect(await memoWrites(page, "a")).toBe(0);
      } else {
        await expect(editor(page)).toHaveText("안녕");
        expect(await memoText(page, "a")).toBe("안녕");
        await menu(page, "undo");
        await expect(editor(page)).toHaveText("다른 앱");
      }
      await menu(page, "undo");
      await expect(editor(page)).toHaveText("안녕");
      await expect.poll(() => memoText(page, "a")).toBe("안녕");
    });

test(`${KEEP} leaves the text, the cursor, the folds and the scroll as they were`, async ({
  page,
}) => {
  const sections = Array.from(
    { length: 40 },
    (_, i) => `# 제목 ${i}\n\n${"본문\n".repeat(6)}`,
  ).join("\n");
  await start(page, {
    memos: { a: fakeMemo("가.md", sections) },
    session: paneSession([[memoTab("a")]]),
  });
  await editor(page).focus();
  const look = () =>
    page.evaluate(() => {
      const { view } = window.__tote.app;
      return {
        text: view.state.doc.toString(),
        cursor: view.state.selection.toJSON(),
        scroll: view.scrollDOM.scrollTop,
        folds: view.contentDOM.querySelectorAll(".cm-foldPlaceholder").length,
      };
    });
  await page.locator('.cm-foldGutter span[title="접기"]').nth(1).click();
  await typeAndChangeElsewhere(page, "a", "끝", "다른 앱");
  await page.evaluate(() => {
    const { view } = window.__tote.app;
    view.dispatch({ selection: { anchor: 3, head: 7 } });
    view.scrollDOM.scrollTop = 60;
  });
  await expect(answer(page, KEEP)).toBeVisible();
  await expect.poll(async () => (await look()).scroll).toBe(60);
  const before = await look();
  expect(before.folds).toBe(1);
  await answer(page, KEEP).click();
  await expect(page.locator(".banner")).toBeHidden();
  await writesSettled(page);
  expect(await look()).toEqual(before);
  expect(await memoWrites(page, "a")).toBe(1);
  // The keys are the editor's after the button: ⌘Z needs no click into the text.
  await page.keyboard.press("Meta+z");
  await expect(editor(page)).toHaveText("다른 앱");
  await page.keyboard.press("Meta+z");
  expect((await look()).text).toBe(before.text);
  await page.keyboard.press("Meta+z");
  expect((await look()).text).toBe(sections);
});

for (const pick of [TAKE, KEEP])
  test(`${pick} answered while another tab is on show: the tab left has its ⌘Z`, async ({
    page,
  }) => {
    await start(page, { memos, session: paneSession([[memoTab("a"), memoTab("b")]]) });
    await expect(editor(page)).toHaveText("첫째");
    await typeAndChangeElsewhere(page, "a", " 내 글", "다른 앱");
    // The file's text is slow to come: the other tab is on show by then.
    const release = await page.evaluateHandle(() => {
      const { backend } = window.__tote;
      const read = backend.readMemo.bind(backend);
      let go!: () => void;
      const held = new Promise<void>((resolve) => (go = resolve));
      backend.readMemo = async (id) => {
        const bytes = await read(id);
        if (id === "a") await held;
        return bytes;
      };
      return go;
    });
    await answer(page, pick).click();
    await page.locator(TAB, { hasText: "나" }).click();
    await expect(editor(page)).toHaveText("둘째");
    await release.evaluate((go) => go());
    await writesSettled(page);
    await expect(editor(page)).toHaveText("둘째");
    await page.locator(TAB, { hasText: "가" }).click();
    await expect(editor(page)).toHaveText(pick === TAKE ? "다른 앱" : "첫째 내 글");
    await expect(page.locator(".banner")).toBeHidden();
    await menu(page, "undo");
    await expect(editor(page)).toHaveText(pick === TAKE ? "첫째 내 글" : "다른 앱");
    await expect.poll(() => memoText(page, "a")).toBe(pick === TAKE ? "첫째 내 글" : "다른 앱");
    expect(await memoText(page, "b")).toBe("둘째");
  });

for (const pick of [TAKE, KEEP])
  test(`${pick} in one pane of two is undone in that pane`, async ({ page }) => {
    await start(page, { memos, session: paneSession([[memoTab("a")], [memoTab("b")]]) });
    const [left, right] = [page.locator(".pane").nth(0), page.locator(".pane").nth(1)];
    await expect(editor(right)).toHaveText("둘째");
    await typeAndChangeElsewhere(page, "a", " 내 글", "다른 앱");
    await editor(right).click();
    await expect(editor(right)).toBeFocused();
    await answer(left, pick).click();
    await expect(editor(left)).toHaveText(pick === TAKE ? "다른 앱" : "첫째 내 글");
    await expect(left.locator(".banner")).toBeHidden();
    await page.keyboard.press("Meta+z");
    await expect(editor(left)).toHaveText(pick === TAKE ? "첫째 내 글" : "다른 앱");
    await expect(editor(right)).toHaveText("둘째");
  });

test(`${TAKE} in a second window is undone there`, async ({ context }) => {
  const first = await startWindows(context, { memos });
  await first.locator(".memo-row", { hasText: "나" }).click();
  await expect(editor(first)).toHaveText("둘째");
  const second = await openWindow(context, "ws-2");
  await second.locator(".memo-row", { hasText: "가" }).click();
  await expect(editor(second)).toHaveText("첫째");
  await typeAndChangeElsewhere(second, "a", " 내 글", "다른 앱");
  await answer(second, TAKE).click();
  await expect(editor(second)).toHaveText("다른 앱");
  await second.keyboard.press("Meta+z");
  await expect(editor(second)).toHaveText("첫째 내 글");
  await expect.poll(() => memoText(second, "a")).toBe("첫째 내 글");
  await expect(editor(first)).toHaveText("둘째");
});

test("the edits ⌘Z brings back to an external file outlive the app dying at once", async ({
  page,
}) => {
  await start(page, { files: { "/x/a.sh": fakeFile("v1") }, picks: ["/x/a.sh"] });
  await menu(page, "open-file");
  await expect(editor(page)).toHaveText("v1");
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.insertText(" mine");
  const drafts = () => page.evaluate(() => Object.keys(window.__tote.backend.data.drafts));
  await expect.poll(drafts).toEqual(["/x/a.sh"]);
  await page.evaluate(
    ([data]) => {
      const { backend } = window.__tote;
      backend.data.files["/x/a.sh"] = data;
      backend.outside({ kind: "external", path: "/x/a.sh", state: "modified" });
    },
    [fakeFile("v2")] as const,
  );
  await answer(page, TAKE).click();
  await expect(editor(page)).toHaveText("v2");
  await expectTab(page.locator(ACTIVE_TAB), "dirty", false);
  expect(await drafts()).toEqual([]);
  // A tenth of a second after ⌘Z, where typed text would wait a whole one.
  expect(
    await page.evaluate(async () => {
      const { backend } = window.__tote;
      backend.menu("undo");
      await new Promise((resolve) => setTimeout(resolve, 100));
      return Object.keys(backend.data.drafts);
    }),
  ).toEqual(["/x/a.sh"]);
  await page.reload();
  await ready(page);
  await expect(editor(page)).toHaveText("v1 mine");
  await expectTab(page.locator(ACTIVE_TAB), "dirty");
  await expect(page.locator(".banner")).toBeHidden();
  expect(await page.evaluate(() => window.__tote.backend.fileText("/x/a.sh"))).toBe("v2");
});
