import { expect, test } from "@playwright/test";

import { fakeMemo } from "../../src/backend/fake";
import { quietErrors, ready, sessionPane, start } from "./helpers";

const LISTING_FAILED = "the workspace could not be read";

const twoTabSession = JSON.stringify({
  version: 1,
  activeTab: 1,
  tabs: [
    { kind: "memo", memoId: "a" },
    { kind: "memo", memoId: "b" },
  ],
});

test("a failed memo listing at start keeps the session file as it was", async ({ page }) => {
  const session = twoTabSession;
  await quietErrors(page, LISTING_FAILED);
  await start(page, {
    memos: { a: fakeMemo("가.md", "첫째"), b: fakeMemo("나.md", "둘째") },
    session,
    failListMemos: 1,
  });
  const message = page.locator(".status-message");
  await expect(message).toHaveText(`작업을 완료하지 못했습니다: ${LISTING_FAILED}`);
  await expect(message).toHaveClass(/error/);
  // A flush (window close, quit) and hiding the window are what write the session.
  await page.evaluate(() => window.__tote.backend.requestFlush(1));
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.flushed))
    .toEqual([{ id: 1 }]);
  await page.evaluate(() => window.__tote.app.flushAll());
  expect(await page.evaluate(() => window.__tote.backend.data.session)).toBe(session);

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".tab .tab-title")).toHaveText(["가", "나"]);
  await expect(page.locator(".tab.active .tab-title")).toHaveText("나");
  await expect(message).not.toHaveClass(/error/);
  // From here on the session is written.
  await page.locator(".tab", { hasText: "가" }).click();
  await expect.poll(async () => (await sessionPane(page)).activeTab).toBe(0);
});

test("a restart writes the session as version 2", async ({ page }) => {
  await start(page, {
    memos: {
      a: fakeMemo("가.md", "첫째"),
      b: fakeMemo("나.md", "둘째"),
      c: fakeMemo("다.md", "셋째"),
    },
    session: twoTabSession,
  });
  await expect(page.locator(".tab .tab-title")).toHaveText(["가", "나"]);
  await page.locator(".memo-row", { hasText: "다" }).click();
  await expect(page.locator(".tab .tab-title")).toHaveText(["가", "나", "다"]);
  await expect.poll(async () => (await sessionPane(page)).tabs.length).toBe(3);
  await page.reload();
  await ready(page);
  await expect(page.locator(".tab .tab-title")).toHaveText(["가", "나", "다"]);
  await expect(page.locator(".tab.active .tab-title")).toHaveText("다");
  expect(await page.evaluate(() => JSON.parse(window.__tote.backend.data.session!).version)).toBe(
    2,
  );
});

test("the window has one pane holding the tab bar and the editor", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", "첫째") }, session: twoTabSession });
  const pane = page.locator("main.main > .panes > .pane");
  await expect(pane).toHaveCount(1);
  await expect(pane.locator(".tabbar")).toHaveCount(1);
  await expect(pane.locator(".cm-editor")).toHaveCount(1);
  await expect(page.locator("main.main > .statusbar")).toHaveCount(1);
});

test("an empty pane shows no status bar until there is something to say", async ({ page }) => {
  await start(page);
  const bar = page.locator("main.main > .statusbar");
  await expect(bar).toBeHidden();
  await page.evaluate(() => window.__tote.backend.notice("워크스페이스가 없습니다: 없는곳"));
  await expect(bar).toBeVisible();
});

test("a CLI failure shows in the status bar", async ({ page }) => {
  await start(page);
  await page.evaluate(() => window.__tote.backend.notice("워크스페이스가 없습니다: 없는곳"));
  const message = page.locator(".status-message");
  await expect(message).toHaveText("워크스페이스가 없습니다: 없는곳");
  await expect(message).toHaveClass(/error/);
});

test("a deferred restore that fails is tried again by the next listing", async ({ page }) => {
  await quietErrors(page, LISTING_FAILED, "the session could not be read");
  await start(page, {
    memos: { a: fakeMemo("가.md", "첫째"), b: fakeMemo("나.md", "둘째") },
    session: twoTabSession,
    failListMemos: 1,
  });
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const read = backend.readWindowLayout.bind(backend);
    let failures = 1;
    backend.readWindowLayout = async (...args) => {
      if (failures-- > 0) throw new Error("the session could not be read");
      return read(...args);
    };
  });
  const message = page.locator(".status-message");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(message).toHaveText("오류: the session could not be read");
  await expect(page.locator(".tab")).toHaveCount(0);

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".tab .tab-title")).toHaveText(["가", "나"]);
  await page.locator(".tab", { hasText: "가" }).click();
  await expect.poll(async () => (await sessionPane(page)).activeTab).toBe(0);
});

test("a CLI failure stays in the status bar after the opens of the same request", async ({
  page,
}) => {
  await start(page, { memos: { a: fakeMemo("가.md", "첫째") } });
  // `tote -i 없는.txt 가.md`: the failure is queued first, the memo it made after it.
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    backend.data.pending.push(
      { kind: "notice", message: "/없는.txt 를 가져오지 못했습니다: not found" },
      { kind: "memo", id: "a" },
    );
    backend.poke();
  });
  await expect(page.locator(".cm-content")).toHaveText("첫째");
  const message = page.locator(".status-message");
  await expect(message).toHaveText("/없는.txt 를 가져오지 못했습니다: not found");
  await expect(message).toHaveClass(/error/);
});
