import { expect, test, type Locator, type Page } from "@playwright/test";

import { LONG_LINE_LIMIT, MEMO_SAVE_DELAY_MS, RECOVERED_NOTICE } from "../../src/app/docs";
import { fakeFile, fakeMemo } from "../../src/backend/fake";
import {
  ACTIVE_TITLE,
  MODAL_INPUT,
  TAB,
  TAB_CLOSE,
  TAB_TITLE,
  TITLE,
  holdSaveAnswers,
  memoWrites,
  menu,
  paneSession,
  quietErrors,
  ready,
  sessionPane,
  start,
} from "./helpers";

test("a new memo is named after its first line once the cursor leaves it", async ({ page }) => {
  await start(page);
  await menu(page, "new-memo");
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.type("# 회의 준비");
  await page.keyboard.press("Enter");
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["회의 준비"]);
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("회의 준비");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoTextByFile("회의 준비.md")))
    .toBe("# 회의 준비\n");
});

test("closing an empty new memo leaves no file behind", async ({ page }) => {
  await start(page);
  await menu(page, "new-memo");
  await expect(page.locator(TAB)).toHaveCount(1);
  await menu(page, "close-tab");
  await expect(page.locator(TAB)).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(window.__tote.backend.data.memos))).toEqual([]);
  await expect(page.locator(".editor-placeholder")).toContainText("열린 메모가 없습니다");
});

test("a key pressed while a closing memo is named is not saved over the memo opened again", async ({
  page,
}) => {
  await start(page);
  await menu(page, "new-memo");
  await page.keyboard.insertText("제목");
  // The close saves the memo, then names it after its first line: that answer is held.
  await page.evaluate(() => {
    const { backend } = window.__tote;
    const real = backend.retitleMemo.bind(backend);
    backend.retitleMemo = async (...args) => {
      await new Promise<void>((go) => ((window as { letGo?: () => void }).letGo = go));
      return real(...args);
    };
  });
  await menu(page, "close-tab");
  await page.waitForFunction(() => "letGo" in window);
  await page.keyboard.insertText(" 늦은 글");
  await page.evaluate(() => (window as { letGo?: () => void }).letGo!());
  await expect(page.locator(TAB)).toHaveCount(0);

  await page.locator(".memo-row", { hasText: "제목" }).click();
  await expect(page.locator(".cm-content")).toHaveText("제목");
  await page.locator(".cm-content").click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(" 새 글");
  // Saved at once, as when the window loses the focus, and still there once every timer has run.
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  const text = () => page.evaluate(() => window.__tote.backend.memoTextByFile("제목.md"));
  await expect.poll(text).toBe("제목 새 글");
  await page.waitForTimeout(MEMO_SAVE_DELAY_MS * 2);
  expect(await text()).toBe("제목 새 글");
});

test("a memo that cannot be saved as it closes is shown again, with the reason", async ({
  page,
}) => {
  await quietErrors(page, "no space left on device");
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유") }, failWrites: 1000 });
  await page.locator(".memo-row").click();
  await expect(page.locator(".cm-content")).toHaveText("우유");
  await page.keyboard.insertText("두부 ");
  await menu(page, "close-tab");
  await expect(page.locator(".status-message")).toHaveText(
    "작업을 완료하지 못했습니다: no space left on device",
  );
  await expect(page.locator(TAB)).toHaveCount(1);
  await expect(page.locator(".cm-content")).toHaveText("두부 우유");
  await expect(page.locator(".cm-content")).toBeFocused();
});

test("closing an empty new memo leaves the file when another app has written into it", async ({
  page,
}) => {
  await start(page);
  await menu(page, "new-memo");
  await expect(page.locator(TAB)).toHaveCount(1);
  // Written elsewhere, the watcher silent: the tab still believes the memo is empty.
  await page.evaluate(
    ([data]) => {
      const { memos } = window.__tote.backend.data;
      for (const memo of Object.values(memos)) Object.assign(memo, { data, modifiedMs: 900 });
    },
    [fakeFile("다른 앱이 쓴 글")] as const,
  );
  await menu(page, "close-tab");
  await expect(page.locator(TAB)).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const { backend } = window.__tote;
      return Object.keys(backend.data.memos).map((id) => backend.memoText(id));
    }),
  ).toEqual(["다른 앱이 쓴 글"]);
  await expect(page.locator(".memo-row")).toHaveCount(1);
});

test("restoring a session reads only the active tab", async ({ page }) => {
  const session = {
    version: 1,
    activeTab: 1,
    tabs: [
      { kind: "memo", memoId: "a" },
      { kind: "memo", memoId: "b", selection: { ranges: [{ anchor: 1, head: 1 }], main: 0 } },
    ],
  };
  await start(page, {
    memos: { a: fakeMemo("가.md", "첫째"), b: fakeMemo("나.md", "둘째") },
    session: JSON.stringify(session),
  });
  await expect(page.locator(TAB_TITLE)).toHaveText(["가", "나"]);
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("나");
  expect(await page.evaluate(() => window.__tote.backend.data.reads)).toEqual({ b: 1 });
  expect(await page.evaluate(() => window.__tote.app.view.state.selection.main.head)).toBe(1);
  await page.locator(TAB, { hasText: "가" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.reads))
    .toEqual({ a: 1, b: 1 });
});

test("tabs, the active tab and the cursor come back after a restart", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", "첫째 줄\n둘째 줄") } });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await expect(page.locator(".cm-content")).toContainText("둘째 줄");
  await page.evaluate(() => window.__tote.app.view.dispatch({ selection: { anchor: 6 } }));
  await expect
    .poll(async () => (await sessionPane(page)).tabs[0]?.selection?.ranges[0].anchor)
    .toBe(6);
  await page.reload();
  await ready(page);
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("가");
  expect(await page.evaluate(() => window.__tote.app.view.state.selection.main.head)).toBe(6);
});

test("a flush request writes pending edits and the title before answering", async ({ page }) => {
  await start(page);
  await menu(page, "new-memo");
  await expect(page.locator(".cm-content")).toBeFocused();
  // One insert: a fast second key on an empty line can land first in WebKit (real input: Task 16).
  await page.keyboard.insertText("급히 끈다");
  await page.evaluate(() => window.__tote.backend.requestFlush(7));
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.flushed))
    .toEqual([{ id: 7 }]);
  const files = await page.evaluate(() =>
    Object.values(window.__tote.backend.data.memos).map((m) => m.file),
  );
  expect(files).toEqual(["급히 끈다.md"]);
  expect(await page.evaluate(() => window.__tote.backend.memoTextByFile("급히 끈다.md"))).toBe(
    "급히 끈다",
  );
  expect((await sessionPane(page)).tabs.map((tab) => tab.kind)).toEqual(["memo"]);
});

test("the memo list filters by name", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("회의록.md", ""), b: fakeMemo("장보기.md", "") } });
  await page.getByPlaceholder("메모 검색").fill("회의");
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["회의록"]);
});

test("a memo the person renamed keeps that name", async ({ page }) => {
  await start(page);
  await menu(page, "new-memo");
  await expect(page.locator(".cm-content")).toBeFocused();
  // One insert: a fast second key on an empty line can land first in WebKit (real input: Task 16).
  await page.keyboard.insertText("첫 줄");
  await menu(page, "rename");
  const input = page.locator(MODAL_INPUT);
  await input.fill("목록.txt");
  await input.press("Enter");
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("목록.txt");
  // Leaving the title line is when an automatic title would apply.
  await page.keyboard.press("Enter");
  // One insert: a fast second key on an empty line can land first in WebKit (real input: Task 16).
  await page.keyboard.insertText("둘째 줄");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoTextByFile("목록.txt")))
    .toBe("첫 줄\n둘째 줄");
  const files = await page.evaluate(() =>
    Object.values(window.__tote.backend.data.memos).map((m) => m.file),
  );
  expect(files).toEqual(["목록.txt"]);
});

test("a memo gone from disk says so, without 텍스트로 열기", async ({ page }) => {
  const session = {
    version: 1,
    activeTab: 0,
    tabs: [
      { kind: "memo", memoId: "a" },
      { kind: "memo", memoId: "b" },
    ],
  };
  await start(page, {
    memos: { a: fakeMemo("가.md", "첫째"), b: fakeMemo("나.md", "둘째") },
    session: JSON.stringify(session),
  });
  // Deleted in Finder while its tab waited to be read.
  await page.evaluate(() => {
    delete window.__tote.backend.data.memos.b;
  });
  await page.locator(TAB, { hasText: "나" }).click();
  await expect(page.locator(".editor-placeholder p")).toHaveText("파일을 찾을 수 없습니다");
  await expect(page.getByRole("button", { name: "텍스트로 열기" })).toHaveCount(0);
});

test("recovering a vanished memo moves the sidebar highlight to the new memo", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", "첫째") } });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await expect(page.locator(".memo-row.active")).toHaveCount(1);
  await expect(page.locator(".cm-content")).toBeFocused();
  // Deleted in Finder while the tab was open: the next save makes a new memo of the text.
  await page.evaluate(() => delete window.__tote.backend.data.memos.a);
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.insertText(" 둘");
  await expect(page.locator(".status-message")).toHaveText(RECOVERED_NOTICE);
  // Coming back to the window lists the folder again: only the new memo is left in it.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["가"]);
  await expect(page.locator(".memo-row.active")).toHaveCount(1);
});

/** Calls `slowCalls` may delay. File reads are not among them: a loading tab is made with
 * `holdReads`, which a slow run cannot outlast. */
type SlowCall = "scanText" | "issueFileToken";

/** Makes each of `names` on the fake wait before it answers: 150 ms (`"timer"`), or until the page's
 * `releaseCalls` is called (`"held"`). */
async function gateCalls(
  page: Page,
  names: readonly string[],
  gate: "timer" | "held",
): Promise<void> {
  await page.evaluate(
    ([names, gate]) => {
      const backend = window.__tote.backend as unknown as Record<
        string,
        (...args: unknown[]) => Promise<unknown>
      >;
      const held =
        gate === "held"
          ? new Promise<void>((resolve) => Object.assign(window, { releaseCalls: resolve }))
          : null;
      for (const name of names) {
        const call = backend[name];
        backend[name] = async (...args) => {
          await (held ?? new Promise((resolve) => setTimeout(resolve, 150)));
          return call.apply(backend, args);
        };
      }
    },
    [names, gate] as const,
  );
}

/** The app calls the backend over IPC, the fake answers at once: without a delay there is never
 * a moment between a tab switch and what the tab shows. */
function slowCalls(page: Page, ...names: SlowCall[]): Promise<void> {
  return gateCalls(page, names, "timer");
}

/** Holds memo reads (`readMemo`) and external opens (`openExternal`) until the returned function
 * is called: a tab picked meanwhile is still loading however long the test takes to type, where a
 * delay ends on its own and lets the keys of a slow run land after the read. */
async function holdReads(page: Page): Promise<() => Promise<void>> {
  await gateCalls(page, ["readMemo", "openExternal"], "held");
  return () => page.evaluate(() => (window as unknown as { releaseCalls(): void }).releaseCalls());
}

// A tab still reading its file is not yet in the editor; keys typed meanwhile must not land in
// the tab left behind, which would save them into a document the person no longer sees. They are
// dropped: the new tab's exact text shows that none of them went into it either.
test("keys typed while a file opened with ⌘O loads do not reach the tab left, nor its memo", async ({
  page,
}) => {
  await start(page, {
    memos: { a: fakeMemo("a.txt", "AAA") },
    files: { "/x/n.md": fakeFile("# 새") },
    picks: ["/x/n.md"],
  });
  await page.locator(".memo-row", { hasText: "a" }).click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.press("Meta+ArrowDown");
  const release = await holdReads(page);
  await menu(page, "open-file");
  await page.keyboard.type("xy");
  await release();
  await expect(page.locator(".cm-content")).toHaveText("# 새");
  await page.waitForTimeout(700); // past the memo's save delay
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("AAA");
  await page.locator(".memo-row", { hasText: "a" }).click();
  await expect(page.locator(".cm-content")).toHaveText("AAA");
});

// A guard, not evidence for the fix: clicking a row already takes the focus off the editor, so
// this passed before it too.
test("guard: keys typed while a memo picked in the list loads do not reach the tab left", async ({
  page,
}) => {
  await start(page, { memos: { a: fakeMemo("a.txt", "AAA"), b: fakeMemo("b.md", "# 둘") } });
  await page.locator(".memo-row", { hasText: "a" }).click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.press("Meta+ArrowDown");
  const release = await holdReads(page);
  await page.locator(".memo-row", { hasText: "b" }).click();
  await page.keyboard.type("xy");
  await release();
  await expect(page.locator(".cm-content")).toHaveText("# 둘");
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("AAA");
  await page.locator('.memo-row[title="a.txt"]').click();
  await expect(page.locator(".cm-content")).toHaveText("AAA");
});

test("keys typed while a restored tab picked in the tab bar loads do not reach the tab left", async ({
  page,
}) => {
  const session = {
    version: 1,
    activeTab: 0,
    tabs: [
      { kind: "memo", memoId: "a" },
      { kind: "memo", memoId: "b" },
    ],
  };
  await start(page, {
    memos: { a: fakeMemo("a.txt", "AAA"), b: fakeMemo("b.md", "# 둘") },
    session: JSON.stringify(session),
  });
  await page.locator(".cm-content").click();
  await page.keyboard.press("Meta+ArrowDown");
  const release = await holdReads(page);
  // The title, not the tab: the middle of a short tab is its close button.
  await page.locator(TITLE, { hasText: "b" }).click();
  await page.keyboard.type("xy");
  await release();
  await expect(page.locator(".cm-content")).toHaveText("# 둘");
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("AAA");
  await page.locator(TITLE, { hasText: "a.txt" }).click();
  await expect(page.locator(".cm-content")).toHaveText("AAA");
});

// A tab shown as something other than the editor: the view must not keep the tab left either.

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

/** Memo `b` is already open and shown as `shown`; from memo `a` (focused, cursor at the end) ⌘⇧]
 * goes to `b` and keys are typed there — once `b` is on show, or with `early` at once, while the
 * `slow` backend calls of showing it are still on their way. Memo `a` must come back as it was. */
async function typeAfterKeyboardSwitch(
  page: Page,
  b: { file: string; autoTitle: boolean; data: string; modifiedMs: number },
  shown: (page: Page) => Locator,
  options: { prepare?: (page: Page) => Promise<void>; early?: boolean; slow?: SlowCall[] } = {},
): Promise<void> {
  const { prepare = async () => {}, early = false, slow = [] } = options;
  await start(page, { memos: { a: fakeMemo("a.txt", "AAA"), b } });
  await page.locator(`.memo-row[title="${b.file}"]`).click();
  await prepare(page);
  await expect(shown(page)).toBeVisible();
  await page.locator('.memo-row[title="a.txt"]').click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.press("Meta+ArrowDown");
  await slowCalls(page, ...slow);
  await menu(page, "next-tab");
  if (!early) await expect(shown(page)).toBeVisible();
  await page.keyboard.type("xy");
  await expect(shown(page)).toBeVisible();
  await page.waitForTimeout(700); // past the memo's save delay
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("AAA");
  await page.locator('.memo-row[title="a.txt"]').click();
  await expect(page.locator(".cm-content")).toHaveText("AAA");
}

test("keys typed in a tab showing its preview do not reach the tab left", async ({ page }) => {
  await typeAfterKeyboardSwitch(
    page,
    fakeMemo("b.md", "# 둘"),
    (page) => page.locator("iframe.viewer-frame"),
    { prepare: (page) => menu(page, "toggle-preview") },
  );
});

test("keys typed in a tab showing a viewer do not reach the tab left", async ({ page }) => {
  await typeAfterKeyboardSwitch(
    page,
    { file: "pic.png", autoTitle: false, data: fakeFile(PNG), modifiedMs: 1 },
    (page) => page.locator("iframe.viewer-frame"),
  );
});

test("keys typed in a tab showing the large text viewer do not reach the tab left", async ({
  page,
}) => {
  await typeAfterKeyboardSwitch(
    page,
    fakeMemo("long.txt", "L".repeat(LONG_LINE_LIMIT + 1)),
    (page) => page.locator(".large-text"),
  );
});

test("keys typed in a tab showing a placeholder do not reach the tab left", async ({ page }) => {
  await typeAfterKeyboardSwitch(
    page,
    {
      file: "latin1.txt",
      autoTitle: false,
      data: fakeFile(new Uint8Array([0x63, 0x61, 0x66, 0xe9])),
      modifiedMs: 1,
    },
    (page) => page.locator(".editor-placeholder p", { hasText: "텍스트로 열 수 없는 파일입니다" }),
  );
});

// The switch itself lets go of the tab left: keys typed before the new tab is on show (a token,
// a scan of a large file, a viewer page on its way) are dropped, whatever that tab shows.
test("keys typed while a large text tab gets its viewer do not reach the tab left", async ({
  page,
}) => {
  await typeAfterKeyboardSwitch(
    page,
    fakeMemo("long.txt", "L".repeat(LONG_LINE_LIMIT + 1)),
    (page) => page.locator(".large-text"),
    { early: true, slow: ["scanText", "issueFileToken"] },
  );
});

test("keys typed while a viewer tab gets its file do not reach the tab left", async ({ page }) => {
  await typeAfterKeyboardSwitch(
    page,
    { file: "pic.png", autoTitle: false, data: fakeFile(PNG), modifiedMs: 1 },
    (page) => page.locator("iframe.viewer-frame"),
    { early: true, slow: ["issueFileToken"] },
  );
});

test("keys typed while a preview tab's viewer starts do not reach the tab left", async ({
  page,
}) => {
  await typeAfterKeyboardSwitch(
    page,
    fakeMemo("b.md", "# 둘"),
    (page) => page.locator("iframe.viewer-frame"),
    { prepare: (page) => menu(page, "toggle-preview"), early: true },
  );
});

test("keys typed after ⇧⌘P turns the tab to its preview do not edit the hidden text", async ({
  page,
}) => {
  await start(page, { memos: { a: fakeMemo("a.md", "# 하나") } });
  await page.locator('.memo-row[title="a.md"]').click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.press("Meta+ArrowDown");
  await menu(page, "toggle-preview");
  await expect(page.locator("iframe.viewer-frame")).toBeVisible();
  await page.keyboard.type("xy");
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("# 하나");
  await menu(page, "toggle-preview");
  await expect(page.locator(".cm-content")).toHaveText("# 하나");
});

test("another window's change to the memo list shows here", async ({ page }) => {
  await start(page);
  const calls = () => page.evaluate(() => window.__tote.backend.data.listMemosCalls ?? 0);
  const before = await calls();
  await page.evaluate(
    (memo) => {
      const backend = window.__tote.backend;
      backend.data.memos["from-other-window"] = memo;
      backend.memosChanged();
      backend.memosChanged();
      backend.memosChanged();
    },
    fakeMemo("다른 창.md", "다른 창에서 만든 메모"),
  );
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["다른 창"]);
  // Past the 300ms the three were gathered in: still one listing.
  await page.waitForTimeout(500);
  expect(await calls()).toBe(before + 1);
});

test("a memo still opens when claiming its place fails", async ({ page }) => {
  await quietErrors(page, "claim refused");
  await start(page, { memos: { a: fakeMemo("가.md", "첫째") } });
  await page.evaluate(() => {
    window.__tote.backend.claimTabs = () => Promise.reject(new Error("claim refused"));
  });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await expect(page.locator(TAB_TITLE)).toHaveText(["가"]);
  await expect(page.locator(".cm-content")).toHaveText("첫째");
});

test("the not-openable notice sits together in the middle", async ({ page }) => {
  await start(page, {
    files: { "/x/doc.pdf": fakeFile(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00])) },
    picks: ["/x/doc.pdf"],
  });
  await menu(page, "open-file");
  const area = page.locator(".editor-placeholder");
  const body = area.locator(".editor-placeholder-body");
  await expect(body).toHaveCount(1);
  await expect(body.locator("p")).toHaveText("미리 볼 수 없는 파일입니다");
  await expect(body.getByRole("button", { name: "텍스트로 열기" })).toHaveCount(1);
  const [outer, inner, title, button] = await Promise.all([
    area.boundingBox(),
    body.boundingBox(),
    body.locator("p").boundingBox(),
    body.locator("button").boundingBox(),
  ]);
  expect(Math.abs(inner!.y + inner!.height / 2 - (outer!.y + outer!.height / 2))).toBeLessThan(4);
  expect(button!.y - (title!.y + title!.height)).toBeLessThan(80);
});

test("pressing a tab as assistive technology does selects it and closes nothing", async ({
  page,
}) => {
  await start(page, { memos: { a: fakeMemo("가.md", "첫째"), b: fakeMemo("나.md", "둘째") } });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await page.locator(".memo-row", { hasText: "나" }).click();
  await expect(page.locator(TAB)).toHaveCount(2);
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("나");
  // WebKit presses a role=tab element's first button, select, input or editable inside it in its
  // place (`nativeActionElement`): none may be there, or pressing the tab presses that.
  expect(
    await page
      .locator('[role="tab"]')
      .evaluateAll((tabs) =>
        tabs.flatMap((tab) => [
          ...tab.querySelectorAll("button, select, input, [contenteditable]"),
        ]),
      ),
  ).toHaveLength(0);
  // The close button is beside the tab, not in it: the tab's name is the memo's name alone.
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(page.getByRole("tab", { name: "가", exact: true })).toHaveAccessibleName("가");
  await expect(page.getByRole("tab", { name: "나", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // A press is a click with no pointer behind it, on the role=tab element.
  await page
    .getByRole("tab", { name: "가", exact: true })
    .evaluate((tab) => (tab as HTMLElement).click());
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("가");
  await expect(page.getByRole("tab", { name: "가", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator(TAB)).toHaveCount(2);
  await expect(page.locator(".cm-content")).toHaveText("첫째");
});

test("the close mark of a tab closes it, with the mouse and pressed as a button", async ({
  page,
}) => {
  await start(page, {
    memos: { a: fakeMemo("가.md", "첫째"), b: fakeMemo("나.md", "둘째"), c: fakeMemo("다.md", "") },
  });
  await page.locator(".memo-row", { hasText: "다" }).click();
  await page.locator(".memo-row", { hasText: "가" }).click();
  await page.locator(".memo-row", { hasText: "나" }).click();
  await expect(page.locator(TAB)).toHaveCount(3);
  // Every tab's close button is in the accessibility tree, the inactive ones' too.
  await expect(page.getByRole("button", { name: "탭 닫기" })).toHaveCount(3);
  // A middle click on a tab closes it.
  await page.getByRole("tab", { name: "다", exact: true }).click({ button: "middle" });
  await expect(page.locator(TAB_TITLE)).toHaveText(["가", "나"]);
  await page
    .locator(TAB, { hasText: "가" })
    .getByRole("button", { name: "탭 닫기" })
    .evaluate((mark) => (mark as HTMLElement).click());
  await expect(page.locator(TAB_TITLE)).toHaveText(["나"]);
  const close = page.locator(TAB, { hasText: "나" }).getByRole("button", { name: "탭 닫기" });
  await close.click();
  await expect(page.locator(TAB)).toHaveCount(0);
});

test("a tab's close button is named after its tab and follows a rename", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", "첫째"), b: fakeMemo("나.md", "둘째") } });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await page.locator(".memo-row", { hasText: "나" }).click();
  // Listed apart from their tabs (VoiceOver's rotor lists the buttons alone), each says whose it is.
  const names = () =>
    page
      .getByRole("button", { name: /탭 닫기$/ })
      .evaluateAll((marks) => marks.map((mark) => mark.getAttribute("aria-label")));
  expect(await names()).toEqual(["가 탭 닫기", "나 탭 닫기"]);
  await expect(page.getByRole("button", { name: "나 탭 닫기", exact: true })).toHaveCount(1);
  await menu(page, "rename");
  const input = page.locator(MODAL_INPUT);
  await input.fill("목록.md");
  await input.press("Enter");
  await expect(page.locator(TAB_TITLE)).toHaveText(["가", "목록"]);
  await expect(page.getByRole("button", { name: "목록 탭 닫기", exact: true })).toHaveCount(1);
  expect(await names()).toEqual(["가 탭 닫기", "목록 탭 닫기"]);
});

test("a close button pressed with the mouse leaves the keys where they were", async ({ page }) => {
  await start(page, {
    memos: {
      a: fakeMemo("가.md", "첫째"),
      b: fakeMemo("나.md", "둘째"),
      c: fakeMemo("다.md", "셋째"),
    },
  });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await page.locator(".memo-row", { hasText: "나" }).click();
  await page.locator(".memo-row", { hasText: "다" }).click();
  await expect(page.locator(TAB_TITLE)).toHaveText(["가", "나", "다"]);
  await expect(page.locator(".cm-content")).toBeFocused();
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return { close: !!el?.closest(".tab-close"), pane: !!el?.closest(".pane") };
    });
  // Pressed on an inactive tab's close button, dragged off it and let go: nothing is closed, and
  // the button, unseen with the pointer gone, must not hold the keys — Space or Enter would close
  // the tab.
  const box = (await page.locator(TAB, { hasText: "가" }).locator(TAB_CLOSE).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 200, { steps: 5 });
  await page.mouse.up();
  expect(await focused()).toEqual({ close: false, pane: true });
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect(page.locator(TAB_TITLE)).toHaveText(["가", "나", "다"]);
  // Closing an inactive tab with the mouse leaves the keys in the pane too.
  await page.locator(TAB, { hasText: "나" }).locator(TAB_CLOSE).click();
  await expect(page.locator(TAB_TITLE)).toHaveText(["가", "다"]);
  expect(await focused()).toEqual({ close: false, pane: true });
});

test("a video in the workspace under a text name says it is not text", async ({ page }) => {
  // MPEG-TS: `G` and binary bytes. Rust refuses the read after the first bytes (`read_memo`).
  const video = fakeFile(new Uint8Array([0x47, 0x00, 0x11]));
  await start(page, {
    memos: { a: { file: "녹화.ts", autoTitle: false, data: video, modifiedMs: 1 } },
  });
  await page.locator(".memo-row", { hasText: "녹화" }).click();
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
});

/** The tabs the window keeps a highlighter document for that are in none of its panes: each holds
 * its text and undo history for as long as the page lives. */
const strayHighlights = (page: Page) =>
  page.evaluate(() => {
    const app = window.__tote.app as unknown as { highlights: Map<{ tabId: string }, unknown> };
    const open = new Set<string>(
      window.__tote.app.panes.flatMap((pane) => pane.tabs.list.map((doc) => doc.tabId)),
    );
    return [...app.highlights.keys()].filter((doc) => !open.has(doc.tabId)).length;
  });

const keptHighlights = (page: Page) =>
  page.evaluate(
    () => (window.__tote.app as unknown as { highlights: Map<unknown, unknown> }).highlights.size,
  );

test("a tab closed while its file is read is not kept for the highlighter", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("a.md", "# 하나"), b: fakeMemo("b.md", "# 둘") } });
  await page.locator(".memo-row", { hasText: "a" }).click();
  await expect(page.locator(".cm-content")).toHaveText("# 하나");
  // The tab on show is kept: the count below is of something.
  expect(await keptHighlights(page)).toBe(1);
  const release = await holdReads(page);
  await page.locator(".memo-row", { hasText: "b" }).click();
  await expect(page.locator(TAB)).toHaveCount(2);
  await menu(page, "close-tab");
  await expect(page.locator(TAB_TITLE)).toHaveText(["a"]);
  await release();
  // The read's answer is taken within the task that released it.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(await strayHighlights(page)).toBe(0);
  expect(await keptHighlights(page)).toBe(1);
});

test("a tab closed before its language's data arrives is not kept for the highlighter", async ({
  page,
}) => {
  await start(page, { memos: { a: fakeMemo("a.md", "# 하나") } });
  await gateCalls(page, ["readExtensionFile"], "held");
  await page.locator(".memo-row", { hasText: "a" }).click();
  await expect(page.locator(".cm-content")).toHaveText("# 하나");
  expect(await keptHighlights(page)).toBe(1);
  await menu(page, "close-tab");
  await expect(page.locator(TAB)).toHaveCount(0);
  expect(await keptHighlights(page)).toBe(0);
  await page.evaluate(async () => {
    (window as unknown as { releaseCalls(): void }).releaseCalls();
    // The language data that was read, then the task after the tab has been told of it.
    await Promise.all(window.__tote.app.languageConfigs.values());
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(await strayHighlights(page)).toBe(0);
});

// A save's answer draws the tab bar again: the close mark must not be made anew under a press, or
// the release finds another element and no click comes.
test("a close mark pressed as a save's answer comes in still closes its tab when let go", async ({
  page,
}) => {
  await start(page, {
    memos: { a: fakeMemo("가.md", "하나"), b: fakeMemo("나.md", "둘") },
    session: paneSession([
      [
        { kind: "memo", memoId: "a" },
        { kind: "memo", memoId: "b" },
      ],
    ]),
  });
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(".cm-content")).toHaveText("하나");
  const release = await holdSaveAnswers(page);
  await page.keyboard.type("x");
  // Written, its answer held: the window has not heard of it.
  await expect.poll(() => memoWrites(page, "a")).toBe(1);
  const box = (await page.locator(TAB, { hasText: "나" }).locator(TAB_CLOSE).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await release();
  await page.mouse.up();
  await expect(page.locator(TAB_TITLE)).toHaveText(["가"]);
});

// The tab typed in takes a new title as its first line is left: it is made anew, and the tabs
// after it are the ones whose close marks a person presses meanwhile.
test("a close mark after a tab that a redraw makes anew still closes its tab when let go", async ({
  page,
}) => {
  await start(page, {
    memos: {
      a: fakeMemo("첫 줄.md", "첫 줄", { autoTitle: true }),
      b: fakeMemo("나.md", "둘"),
      c: fakeMemo("다.md", "셋"),
    },
    session: paneSession([
      [
        { kind: "memo", memoId: "a" },
        { kind: "memo", memoId: "b" },
        { kind: "memo", memoId: "c" },
      ],
    ]),
  });
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(".cm-content")).toHaveText("첫 줄");
  await expect(page.locator(TAB_TITLE)).toHaveText(["첫 줄", "나", "다"]);
  await page.keyboard.press("Meta+ArrowDown");
  // The new name comes with the retitle's answer and with a save's: both are held.
  const releaseSaves = await holdSaveAnswers(page);
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const retitle = backend.retitleMemo.bind(backend);
    const held = new Promise<void>((resolve) =>
      Object.assign(window, { releaseRetitles: resolve }),
    );
    backend.retitleMemo = async (...args) => {
      const info = await retitle(...args);
      await held;
      return info;
    };
  });
  await page.keyboard.type("x");
  // Leaving the first line asks for the title.
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memos.a.file))
    .toBe("첫 줄x.md");
  await expect.poll(() => memoWrites(page, "a")).toBeGreaterThanOrEqual(1);
  await expect(page.locator(TAB_TITLE)).toHaveText(["첫 줄", "나", "다"]);
  const box = (await page.locator(TAB, { hasText: "다" }).locator(TAB_CLOSE).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => {
    (window as unknown as { releaseRetitles(): void }).releaseRetitles();
    return new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  await releaseSaves();
  // The first tab has its new title: its element is another, drawn while 다's mark is pressed.
  await expect(page.locator(TAB_TITLE).first()).toHaveText("첫 줄x");
  await page.mouse.up();
  await expect(page.locator(TAB_TITLE)).toHaveText(["첫 줄x", "나"]);
});
