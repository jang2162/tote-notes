import { expect, test, type Page } from "@playwright/test";

import { fakeFile, fakeMemo } from "../../src/backend/fake";
import type { OutsideChange, WorkspaceChange } from "../../src/backend/types";
import {
  ACTIVE_TAB,
  ACTIVE_TITLE,
  TAB,
  expectTab,
  memoWrites,
  ready,
  sessionPane,
  start,
  typeWhileChangedElsewhere,
  writesSettled,
} from "./helpers";

/** What another app does to memo `id`: new contents, stamped later than anything seeded. */
async function writeElsewhere(page: Page, id: string, text: string): Promise<void> {
  await page.evaluate(
    ([memo, data]) => {
      Object.assign(window.__tote.backend.data.memos[memo], { data, modifiedMs: 900 });
    },
    [id, fakeFile(text)] as const,
  );
}

function outside(page: Page, ...changes: WorkspaceChange[]): Promise<void> {
  const change: OutsideChange = { kind: "workspace", changes };
  return page.evaluate((c) => window.__tote.backend.outside(c), change);
}

const banner = (page: Page) => page.locator(".banner");

test("a memo changed outside is reread silently with the cursor in place", async ({ page }) => {
  await start(page, {
    memos: {
      a: fakeMemo("장보기.md", "우유\n계란", { modifiedMs: 2 }),
      b: fakeMemo("할 일.md", "청소", { modifiedMs: 1 }),
    },
  });
  await page.locator(".memo-row", { hasText: "할 일" }).click();
  await expect(page.locator(".cm-content")).toHaveText("청소");
  await page.evaluate(() => window.__tote.app.view.dispatch({ selection: { anchor: 1 } }));
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["장보기", "할 일"]);

  await writeElsewhere(page, "b", "청소\n빨래");
  await outside(page, { kind: "modified", id: "b" });
  await expect(page.locator(".cm-content")).toHaveText("청소빨래");
  expect(await page.evaluate(() => window.__tote.app.view.state.selection.main.head)).toBe(1);
  await expect(banner(page)).toBeHidden();
  // The listing follows: the memo changed last comes first.
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["할 일", "장보기"]);
  // Typing goes on where the cursor was.
  await page.keyboard.insertText("!");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoText("b")))
    .toBe("청!소\n빨래");
});

const DROPPED = "an edit from a state the tab has replaced was dropped";

/** The page's console warnings that say an edit was dropped (`AppController.onUpdate`). */
function droppedEdits(page: Page): string[] {
  const seen: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning" && message.text().includes(DROPPED)) seen.push(message.text());
  });
  return seen;
}

test("a memo reread while the editor has a layout to measure shows the new text", async ({
  page,
}) => {
  const dropped = droppedEdits(page);
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유") } });
  await page.locator(".memo-row", { hasText: "장보기" }).click();
  await expect(page.locator(".cm-content")).toHaveText("우유");
  await writeElsewhere(page, "a", "우유\n계란");
  // The editor's size changes in the same task, as when the find bar closes: the measure it waits
  // for runs as the reread reads the scroll position, before the new text is put in.
  await page.evaluate(() => {
    const { app, backend } = window.__tote;
    app.view.dom.style.width = "60%";
    app.view.requestMeasure();
    backend.outside({ kind: "workspace", changes: [{ kind: "modified", id: "a" }] });
  });
  await expect(page.locator(".cm-content")).toHaveText("우유계란");
  expect(
    await page.evaluate(() => window.__tote.app.focused.tabs.active?.state?.doc.toString()),
  ).toBe("우유\n계란");
  // The measure's update from the old text is dropped without a word: it carries no edit.
  expect(dropped).toEqual([]);
});

// Nothing puts a shown tab's text in from outside the editor and then lets the editor edit the old
// one: were it to, the keys would never reach the tab nor be saved. That must not go unseen.
test("an edit from a state the tab has replaced is dropped with a warning", async ({ page }) => {
  const dropped = droppedEdits(page);
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유") } });
  await page.locator(".memo-row", { hasText: "장보기" }).click();
  await expect(page.locator(".cm-content")).toHaveText("우유");
  await page.evaluate(() => {
    const { app } = window.__tote;
    const tab = app.focused.tabs.active!;
    tab.state = app.view.state.update({ changes: { from: 2, insert: " 두유" } }).state;
    app.view.dispatch({ changes: { from: 2, insert: " 계란" } });
  });
  expect(
    await page.evaluate(() => window.__tote.app.focused.tabs.active?.state?.doc.toString()),
  ).toBe("우유 두유");
  await expect.poll(() => dropped.length).toBe(1);
});

test("an external change while typing shows the conflict banner and keeps the typed text", async ({
  page,
}) => {
  await typeWhileChangedElsewhere(page);
  await expect(banner(page)).toBeVisible();
  await expect(banner(page).locator(".banner-text")).toHaveText(
    "다른 앱에서 이 파일을 변경했습니다. 사용할 버전을 선택하세요.",
  );
  await expect(page.locator(".cm-content")).toHaveText("우유 계란");
  // The save waits for the choice: its timer runs out and writes nothing.
  await writesSettled(page);
  expect(await memoWrites(page, "a")).toBe(0);
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("두유");

  await banner(page).getByRole("button", { name: "내 변경 사항 사용" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoText("a")))
    .toBe("우유 계란");
  await expect(banner(page)).toBeHidden();
  await expect(page.locator(".cm-content")).toHaveText("우유 계란");
});

test("a save that meets another app's text before the watcher reports it asks instead of writing", async ({
  page,
}) => {
  await typeWhileChangedElsewhere(page, { heard: false });
  // Raised by the save itself, once its timer runs out.
  await expect(banner(page).locator(".banner-text")).toHaveText(
    "다른 앱에서 이 파일을 변경했습니다. 사용할 버전을 선택하세요.",
  );
  await expect(page.locator(".cm-content")).toHaveText("우유 계란");
  await writesSettled(page);
  expect(await memoWrites(page, "a")).toBe(0);
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("두유");
  // Not a failed save: no mark on the tab, no error in the status bar.
  await expectTab(page.locator(ACTIVE_TAB), "failed", false);
  await expect(page.locator(".status-message")).not.toHaveClass(/error/);
  // The watcher's report, late, changes nothing.
  await outside(page, { kind: "modified", id: "a" });
  await expect(page.locator(".cm-content")).toHaveText("우유 계란");

  await banner(page).getByRole("button", { name: "내 변경 사항 사용" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoText("a")))
    .toBe("우유 계란");
  await expect(banner(page)).toBeHidden();
  await expect(page.locator(".cm-content")).toHaveText("우유 계란");
});

test("파일 버전 사용 after a save met another app's text takes that text", async ({ page }) => {
  await typeWhileChangedElsewhere(page, { heard: false });
  await banner(page).getByRole("button", { name: "파일 버전 사용" }).click();
  await expect(page.locator(".cm-content")).toHaveText("두유");
  await expect(banner(page)).toBeHidden();
  await writesSettled(page);
  expect(await memoWrites(page, "a")).toBe(0);
  // Typing on from there saves as usual.
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.insertText("!");
  await expect.poll(() => page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("두유!");
  await expect(banner(page)).toBeHidden();
});

test("파일 버전 사용 replaces the text and clears the banner", async ({ page }) => {
  await typeWhileChangedElsewhere(page);
  await banner(page).getByRole("button", { name: "파일 버전 사용" }).click();
  await expect(page.locator(".cm-content")).toHaveText("두유");
  await expect(banner(page)).toBeHidden();
  // A new state, not an edit: ⌘Z has nothing to take back into the typed text.
  expect(await page.evaluate(() => window.__tote.undoDepth(window.__tote.app.view.state))).toBe(0);
  // In the editor: the banner's button has the keys after the click.
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Meta+z");
  await expect(page.locator(".cm-content")).toHaveText("두유");
  // Nor anything to save: the typed text's save was dropped, and ⌘Z scheduled none.
  await writesSettled(page);
  expect(await memoWrites(page, "a")).toBe(0);
  expect(await page.evaluate(() => window.__tote.backend.memoText("a"))).toBe("두유");
});

/** MPEG-TS under a text name: `G` and binary bytes, which the backend refuses to read as text. */
const VIDEO = new Uint8Array([0x47, 0x00, 0x11, 0x10]);

test("a memo another app turns into a video shows it is not text", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("장보기.ts", "let a;") } });
  await page.locator(".memo-row", { hasText: "장보기" }).click();
  await expect(page.locator(".cm-content")).toHaveText("let a;");
  await page.evaluate(
    ([data]) => Object.assign(window.__tote.backend.data.memos.a, { data, modifiedMs: 900 }),
    [fakeFile(VIDEO)] as const,
  );
  await outside(page, { kind: "modified", id: "a" });
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
});

test("파일 버전 사용 of a memo turned into a video shows it is not text", async ({ page }) => {
  await typeWhileChangedElsewhere(page);
  await expect(banner(page)).toBeVisible();
  await page.evaluate(([data]) => Object.assign(window.__tote.backend.data.memos.a, { data }), [
    fakeFile(VIDEO),
  ] as const);
  await banner(page).getByRole("button", { name: "파일 버전 사용" }).click();
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
  await expect(banner(page)).toBeHidden();
});

test("a deleted memo keeps its text and 다시 저장 brings it back", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유") } });
  await page.locator(".memo-row", { hasText: "장보기" }).click();
  await expect(page.locator(".cm-content")).toHaveText("우유");
  await page.evaluate(() => {
    delete window.__tote.backend.data.memos.a;
  });
  await outside(page, { kind: "removed", id: "a", file: "장보기.md" });
  await expect(banner(page).locator(".banner-text")).toHaveText(
    "파일이 삭제되었습니다. 계속 작성하려면 다시 저장하세요.",
  );
  await expect(page.locator(".cm-content")).toHaveText("우유");
  await expect(page.locator(".memo-row")).toHaveCount(0);

  await banner(page).getByRole("button", { name: "다시 저장" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoTextByFile("장보기.md")))
    .toBe("우유");
  await expect(banner(page)).toBeHidden();
  await expect(page.locator(".status-message")).toHaveText(
    "원래 파일이 없어 새 메모로 저장했습니다",
  );
  await expect(page.locator(".memo-row.active .memo-name")).toHaveText("장보기");
});

test("language data arriving after a removal does not bring the memo back to the list", async ({
  page,
}) => {
  // The language configuration is fetched from the dev server, which answers late under load:
  // held here, it lands after the removal has been listed.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/language-configuration/markdown.json", async (route) => {
    await held;
    await route.continue();
  });
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유") } });
  await page.locator(".memo-row", { hasText: "장보기" }).click();
  await expect(page.locator(".cm-content")).toHaveText("우유");
  await page.evaluate(() => {
    delete window.__tote.backend.data.memos.a;
  });
  await outside(page, { kind: "removed", id: "a", file: "장보기.md" });
  await expect(banner(page)).toBeVisible();
  await expect(page.locator(".memo-row")).toHaveCount(0);

  release();
  await expect
    .poll(() =>
      page.evaluate(
        () => Object.keys(window.__tote.app.focused.tabs.active?.languageData ?? {}).length,
      ),
    )
    .toBeGreaterThan(0);
  await expect(page.locator(".memo-row")).toHaveCount(0);
});

test("a renamed memo keeps its tab and saves under the new name", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유", { autoTitle: true }) } });
  await page.locator(".memo-row", { hasText: "장보기" }).click();
  await expect(page.locator(".cm-content")).toHaveText("우유");
  await page.evaluate(() => {
    Object.assign(window.__tote.backend.data.memos.a, { file: "장 볼 것.md", autoTitle: false });
  });
  await outside(page, { kind: "renamed", id: "a", from: "장보기.md", to: "장 볼 것.md" });
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("장 볼 것");
  await expect(page.locator(".memo-row.active .memo-name")).toHaveText("장 볼 것");

  await page.evaluate(() => window.__tote.app.view.dispatch({ selection: { anchor: 2 } }));
  await page.keyboard.insertText(" 계란");
  // Leaving the title line would retitle a memo tote names; the rename made it the person's.
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoTextByFile("장 볼 것.md")))
    .toBe("우유 계란\n");
  expect(await page.evaluate(() => window.__tote.backend.memoTextByFile("장보기.md"))).toBeNull();
  await expect(page.locator(TAB)).toHaveCount(1);
});

test("the memo list follows added and removed files", async ({ page }) => {
  await start(page, {
    memos: {
      a: fakeMemo("장보기.md", "우유", { modifiedMs: 2 }),
      b: fakeMemo("할 일.md", "청소", { modifiedMs: 1 }),
    },
  });
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["장보기", "할 일"]);
  await page.evaluate(
    ([data]) => {
      const memos = window.__tote.backend.data.memos;
      memos.c = { file: "여행.md", autoTitle: false, data, modifiedMs: 900 };
      delete memos.b;
    },
    [fakeFile("제주")] as const,
  );
  await outside(
    page,
    { kind: "added", id: "c", file: "여행.md" },
    { kind: "removed", id: "b", file: "할 일.md" },
  );
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["여행", "장보기"]);
});

test("closing the window with two conflicts keeps every file as the other app left it and 내 변경 사항 사용 as new memos", async ({
  page,
}) => {
  await start(page, {
    memos: { a: fakeMemo("장보기.md", "우유"), b: fakeMemo("할 일.md", "청소") },
  });
  for (const [id, name, text, typed, theirs] of [
    ["a", "장보기", "우유", " 계란", "두유"],
    ["b", "할 일", "청소", " 빨래", "설거지"],
  ] as const) {
    await page.locator(".memo-row", { hasText: name }).click();
    await expect(page.locator(".cm-content")).toHaveText(text);
    await page.evaluate(() => window.__tote.app.view.dispatch({ selection: { anchor: 2 } }));
    await page.keyboard.insertText(typed);
    await writeElsewhere(page, id, theirs);
    await outside(page, { kind: "modified", id });
    await expect(banner(page)).toBeVisible();
  }
  // What the native side asks of a window that closes or of the app that quits.
  await page.evaluate(() => window.__tote.backend.requestFlush(3));
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.flushed))
    .toEqual([{ id: 3 }]);
  const text = (file: string) =>
    page.evaluate((f) => window.__tote.backend.memoTextByFile(f), file);
  expect(await text("장보기.md")).toBe("두유");
  expect(await text("할 일.md")).toBe("설거지");
  expect(await text("장보기 2.md")).toBe("우유 계란");
  expect(await text("할 일 2.md")).toBe("청소 빨래");
  // Each new memo's tab says so; the status bar stays quiet.
  await expect(banner(page)).toBeVisible();
  await expect(page.locator(".status-message")).toHaveText("");
});

/** A conflict left open on 장보기 and a flush: the tab is now the new memo with the info banner. */
async function keepConflict(page: Page): Promise<void> {
  await typeWhileChangedElsewhere(page);
  await expect(banner(page)).toBeVisible();
  await page.evaluate(() => window.__tote.backend.requestFlush(3));
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.flushed))
    .toEqual([{ id: 3 }]);
}

const KEPT =
  "내 변경 사항을 새 메모로 저장했습니다. 다른 앱에서 변경한 내용은 원래 메모 ‘장보기’에 있습니다.";

test("the conflict-kept banner survives a restart", async ({ page }) => {
  await keepConflict(page);
  await expect(banner(page)).toHaveText(new RegExp(KEPT));
  // The flush wrote the session after the banner went up.
  const pane = await sessionPane(page);
  const tab = pane.tabs[pane.activeTab];
  expect(tab).toMatchObject({ kind: "memo", conflictKept: { memoId: "a" } });
  expect(tab).not.toMatchObject({ memoId: "a" });

  // Start again from that session, as after quitting the app.
  await page.reload();
  await ready(page);
  await expect(banner(page)).toBeVisible();
  await expect(banner(page).locator(".banner-text")).toHaveText(KEPT);
  await expect(page.locator(".cm-content")).toHaveText("우유 계란");
  await banner(page).getByRole("button", { name: "원래 메모 열기" }).click();
  await expect(page.locator(".cm-content")).toHaveText("두유");
  await expect(page.locator(TAB)).toHaveCount(2);
});

test("the conflict-kept banner ends with its tab", async ({ page }) => {
  await keepConflict(page);
  await expect(banner(page)).toBeVisible();
  await page.evaluate(() => window.__tote.backend.menu("close-tab"));
  await expect(page.locator(TAB)).toHaveCount(0);
  await page.locator(".memo-row", { hasText: "장보기 2" }).click();
  await expect(page.locator(".cm-content")).toHaveText("우유 계란");
  await expect(banner(page)).toBeHidden();
});

test("⌘W on a memo with the conflict open keeps the tab and says what to do", async ({ page }) => {
  await typeWhileChangedElsewhere(page);
  await expect(banner(page)).toBeVisible();
  await page.evaluate(() => window.__tote.backend.menu("close-tab"));
  await expect(page.locator(".status-message")).toHaveText("먼저 사용할 버전을 선택하세요");
  await expect(page.locator(TAB)).toHaveCount(1);
  await expect(page.locator(".cm-content")).toHaveText("우유 계란");
});
