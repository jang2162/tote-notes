import { expect, test, type Locator, type Page } from "@playwright/test";

import { defaultFakeData, fakeMemo } from "../../src/backend/fake";
import {
  ACTIVE_TITLE,
  MODAL_INPUT,
  TAB,
  TAB_TITLE,
  drawnWithReact,
  flip,
  holdSaveAnswers,
  memoWrites,
  menu,
  openWindow,
  paneSession,
  settingsScreen,
  start,
  startWindows,
  toggle,
  writesSettled,
} from "./helpers";

// The sidebar's memo list (spec 2026-10-30 「메모 목록 기능 묶음」): renaming from a row's context
// menu, pins, the sort, previews and the filter that finds memos by their content.

const row = (page: Page, name: string) => page.locator(".memo-row", { hasText: name });
const names = (page: Page) => page.locator(".memo-scroller .memo-row .memo-name");
/** The zones' names on show (「고정」, 「메모」). */
const zones = (page: Page) => page.locator(".memo-zone:visible");
const lastMenu = (page: Page) =>
  page.evaluate(() => window.__tote.backend.data.popupMenus?.at(-1) ?? null);

async function renameFromRow(page: Page, from: string, to: string): Promise<void> {
  await row(page, from).click({ button: "right" });
  const input = page.locator(MODAL_INPUT);
  await expect(input).toBeVisible();
  await input.fill(to);
  await input.press("Enter");
}

test("renaming a memo that is not open from its context menu", async ({ page }) => {
  await start(page, {
    memos: {
      a: fakeMemo("가.md", "첫째", { modifiedMs: 2 }),
      b: fakeMemo("나.md", "둘째", { modifiedMs: 1, autoTitle: true }),
    },
    popupMenuPick: "rename",
  });
  await renameFromRow(page, "나", "다.md");
  await expect(names(page)).toHaveText(["가", "다"]);
  expect((await lastMenu(page))?.map((item) => item.text)[0]).toBe("이름 바꾸기…");
  const memo = await page.evaluate(() => window.__tote.backend.data.memos.b);
  expect(memo.file).toBe("다.md");
  expect(memo.autoTitle).toBe(false);
  await expect(page.locator(TAB)).toHaveCount(0);
});

test("renaming an open memo from the sidebar saves it first and renames its tab", async ({
  page,
}) => {
  await start(page, { memos: { a: fakeMemo("가.md", "첫째") }, popupMenuPick: "rename" });
  await row(page, "가").click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.evaluate(() => window.__tote.app.view.dispatch({ selection: { anchor: 2 } }));
  await page.keyboard.insertText(" 더");
  await renameFromRow(page, "가", "라.md");
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("라");
  expect(await page.evaluate(() => window.__tote.backend.memoTextByFile("라.md"))).toBe("첫째 더");
});

test("a bad name from the sidebar shows the same error", async ({ page }) => {
  await start(page, {
    memos: { a: fakeMemo("가.md", ""), b: fakeMemo("나.md", "") },
    popupMenuPick: "rename",
  });
  await renameFromRow(page, "가", "나.md");
  await expect(page.locator(".status-message")).toHaveText("같은 이름이 이미 있습니다");
  await renameFromRow(page, "가", "a/b");
  await expect(page.locator(".status-message")).toHaveText("사용할 수 없는 이름입니다");
  expect(await page.evaluate(() => window.__tote.backend.data.memos.a.file)).toBe("가.md");
});

test("another window's rename reaches this window's open tab", async ({ context }) => {
  const first = await startWindows(context, {
    memos: { a: fakeMemo("가.md", "첫째", { autoTitle: true }) },
    popupMenuPick: "rename",
  });
  await row(first, "가").click();
  await expect(first.locator(ACTIVE_TITLE)).toHaveText("가");
  const second = await openWindow(context, "ws-2");
  // The session of the tab just opened goes out first: later, it could land over the rename.
  await writesSettled(first);
  await renameFromRow(second, "가", "라.md");
  await expect(first.locator(ACTIVE_TITLE)).toHaveText("라");
  // The first window's tab knows the name is the person's now: leaving it asks for no title.
  await first.locator(".cm-content").click();
  await first.keyboard.press("Enter");
  await first.keyboard.insertText("새 줄");
  await expect
    .poll(() => first.evaluate(() => window.__tote.backend.memoTextByFile("라.md")))
    .toBe("첫째\n새 줄");
});

const many = (count: number, pinned: (i: number) => boolean = () => false) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `m${i}`,
      {
        ...fakeMemo(`메모 ${i}.md`, "", { modifiedMs: count - i }),
        ...(pinned(i) ? { pinned: true } : {}),
      },
    ]),
  );

test("pinning a memo moves it to the zone above the list", async ({ page }) => {
  await start(page, {
    memos: {
      a: fakeMemo("가.md", "", { modifiedMs: 2 }),
      b: fakeMemo("나.md", "", { modifiedMs: 1 }),
    },
    popupMenuPick: "pin",
  });
  await row(page, "나").click({ button: "right" });
  await expect(page.locator(".memo-pinned .memo-row .memo-name")).toHaveText(["나"]);
  await expect(names(page)).toHaveText(["가"]);
  await expect(page.locator(".memo-pinned .memo-row .memo-pin")).toHaveCount(
    // The zone's name says it by itself there.
    drawnWithReact("lists") ? 0 : 1,
  );
  expect((await lastMenu(page))?.map((item) => [item.id, item.text])).toEqual([
    ["rename", "이름 바꾸기…"],
    ["pin", "맨 위에 고정"],
    // The conveniences spec's 「메뉴」: with one workspace there is nowhere to move a memo to.
    ["versions", "이전 버전…"],
    ["duplicate", "복제"],
    ["", ""],
    ["reveal-in-finder", "Finder에서 보기"],
    ["copy-path", "경로 복사"],
    // The trash's, below a line (memo trash spec 「휴지통으로 옮기기」).
    ["", ""],
    ["trash", "휴지통으로 이동"],
  ]);
  expect(await page.evaluate(() => window.__tote.backend.data.memos.b.pinned)).toBe(true);
  await expect(zones(page)).toHaveText(["고정", "메모"]);

  await row(page, "나").click({ button: "right" });
  expect((await lastMenu(page))?.[1].text).toBe("고정 해제");
  await expect(names(page)).toHaveText(["가", "나"]);
  await expect(page.locator(".memo-pinned")).toBeHidden();
  await expect(zones(page)).toHaveCount(0);
});

test("the zones' names sit above their rows and are not options", async ({ page }) => {
  await start(page, {
    memos: {
      a: { ...fakeMemo("가.md", "", { modifiedMs: 3 }), pinned: true },
      b: fakeMemo("나.md", "", { modifiedMs: 2 }),
      c: fakeMemo("다.md", "", { modifiedMs: 1 }),
    },
  });
  const list = page.getByRole("listbox", { name: "메모 목록" });
  await expect(zones(page)).toHaveText(["고정", "메모"]);
  // Hidden from assistive technology: each zone is a named group of options instead.
  for (const zone of await zones(page).all())
    await expect(zone).toHaveAttribute("aria-hidden", "true");
  await expect(list.getByRole("option")).toHaveCount(3);
  const look = await zones(page)
    .first()
    .evaluate((el) => {
      const { fontSize, fontWeight, color } = getComputedStyle(el);
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.color = "var(--muted)";
      const muted = getComputedStyle(probe).color;
      probe.remove();
      return { fontSize, fontWeight, muted: color === muted };
    });
  expect(look).toEqual({
    fontSize: drawnWithReact("lists") ? "12px" : "11px",
    fontWeight: "600",
    muted: true,
  });
  await expect(list.getByRole("group", { name: "고정" }).getByRole("option")).toHaveCount(1);
  await expect(list.getByRole("group", { name: "메모" }).getByRole("option")).toHaveCount(2);
  // Each name above its zone's first row, not over it.
  const [pinnedName, restName] = await zones(page).all();
  const pinnedRow = page.locator(".memo-pinned .memo-row").first();
  const restRow = page.locator(".memo-scroller .memo-row").first();
  const below = async (head: Locator, first: Locator) => {
    const [a, b] = [await head.boundingBox(), await first.boundingBox()];
    return b!.y - (a!.y + a!.height);
  };
  expect(await below(pinnedName, pinnedRow)).toBeGreaterThanOrEqual(0);
  expect(await below(restName, restRow)).toBeGreaterThanOrEqual(0);
  expect(await below(restName, restRow)).toBeLessThan(1);
  // ↓ goes from the last pinned row to the first one below, past the name between them.
  await pinnedRow.click({ modifiers: ["Meta"] });
  await expect(list).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(list).toHaveAttribute("aria-activedescendant", "memo-option-b");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(list.locator('[aria-selected="true"]')).toHaveCount(2);
});

test("the 메모 zone loses its name and its group while the filter leaves it no row", async ({
  page,
}) => {
  await start(page, {
    memos: { a: { ...fakeMemo("고정.md", ""), pinned: true }, b: fakeMemo("나머지.md", "") },
  });
  const list = page.getByRole("listbox", { name: "메모 목록" });
  await expect(zones(page)).toHaveText(["고정", "메모"]);
  await expect(list.getByRole("group")).toHaveCount(2);
  await page.getByPlaceholder("메모 검색").fill("고정");
  await expect(names(page)).toHaveCount(0);
  await expect(zones(page)).toHaveText(["고정"]);
  // Only the pinned zone is a group: no group 「메모」 with nothing in it.
  await expect(list.getByRole("group")).toHaveCount(1);
  await expect(list.getByRole("group", { name: "고정" }).getByRole("option")).toHaveCount(1);
  await expect(page.locator(".memo-scroller")).not.toHaveAttribute("role", /./);
  await expect(page.locator(".memo-scroller")).not.toHaveAttribute("aria-label", /./);
  // Back when a row is: the name and the group.
  await page.getByPlaceholder("메모 검색").fill("");
  await expect(zones(page)).toHaveText(["고정", "메모"]);
  await expect(list.getByRole("group", { name: "메모" }).getByRole("option")).toHaveCount(1);
});

test("the list has no zone names while nothing is pinned", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", ""), b: fakeMemo("나.md", "") } });
  await expect(names(page)).toHaveCount(2);
  await expect(zones(page)).toHaveCount(0);
  await expect(page.getByRole("listbox", { name: "메모 목록" }).getByRole("group")).toHaveCount(0);
});

test("a text memo's row has no mark and the other kinds have a drawn one", async ({ page }) => {
  await start(page, {
    memos: {
      a: fakeMemo("가.md", "", { modifiedMs: 6 }),
      b: fakeMemo("나.txt", "", { modifiedMs: 5 }),
      c: fakeMemo("사진.png", "", { modifiedMs: 4 }),
      d: fakeMemo("영상.mp4", "", { modifiedMs: 3 }),
      e: fakeMemo("소리.mp3", "", { modifiedMs: 2 }),
      f: fakeMemo("문서.pdf", "", { modifiedMs: 1 }),
    },
  });
  await expect(names(page)).toHaveText(["가", "나", "사진", "영상", "소리", "문서"]);
  await expect(row(page, "가").locator(".memo-icon")).toHaveCount(0);
  await expect(row(page, "나").locator(".memo-icon")).toHaveCount(0);
  // The name starts where the row's padding ends: no room is kept for a mark.
  const [rowBox, nameBox] = [
    await row(page, "가").boundingBox(),
    await row(page, "가").locator(".memo-name").boundingBox(),
  ];
  expect(nameBox!.x - rowBox!.x).toBe(drawnWithReact("lists") ? 8 : 14);
  const marks = page.locator(".memo-row .memo-icon svg");
  await expect(marks).toHaveCount(4);
  for (const mark of await marks.all()) {
    await expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(await mark.boundingBox()).toMatchObject({ width: 14, height: 14 });
  }
  // Drawn marks, not glyphs: nothing written in the box.
  expect(
    await page.locator(".memo-icon").evaluateAll((els) => els.map((el) => el.textContent)),
  ).toEqual(["", "", "", ""]);
  const shapes = await marks.evaluateAll((els) => els.map((el) => el.innerHTML));
  expect(new Set(shapes).size).toBe(4);
});

test("the pinned zone stays put while the list scrolls", async ({ page }) => {
  await start(page, { memos: many(200, (i) => i === 150) });
  const pinned = page.locator(".memo-pinned .memo-row");
  await expect(pinned.locator(".memo-name")).toHaveText("메모 150");
  const before = await pinned.boundingBox();
  await page.locator(".memo-scroller").evaluate((el) => (el.scrollTop = 2000));
  await expect(names(page).first()).not.toHaveText("메모 0");
  expect(await pinned.boundingBox()).toEqual(before);
});

test("the pinned zone scrolls on its own past 40% of the list", async ({ page }) => {
  await start(page, { memos: many(80, (i) => i < 40) });
  const sizes = await page.evaluate(() => {
    const zone = document.querySelector<HTMLElement>(".memo-pinned")!;
    const pane = document.querySelector<HTMLElement>(".memo-pane")!;
    return { zone: zone.clientHeight, scroll: zone.scrollHeight, pane: pane.clientHeight };
  });
  expect(sizes.zone).toBeLessThanOrEqual(sizes.pane * 0.4 + 1);
  expect(sizes.scroll).toBeGreaterThan(sizes.zone);
  await expect(names(page).first()).toBeVisible();
});

test("the pinned zone hides when no pinned memo matches the filter", async ({ page }) => {
  await start(page, {
    memos: { a: { ...fakeMemo("고정.md", ""), pinned: true }, b: fakeMemo("나머지.md", "") },
  });
  await expect(page.locator(".memo-pinned .memo-row")).toHaveCount(1);
  await page.getByPlaceholder("메모 검색").fill("나머");
  await expect(page.locator(".memo-pinned")).toBeHidden();
  await expect(zones(page)).toHaveCount(0);
  await expect(names(page)).toHaveText(["나머지"]);
  await page.getByPlaceholder("메모 검색").fill("고정");
  await expect(page.locator(".memo-pinned .memo-row")).toHaveCount(1);
  await expect(names(page)).toHaveCount(0);
});

test("another window follows a pin", async ({ context }) => {
  const first = await startWindows(context, {
    memos: { a: fakeMemo("가.md", "") },
    popupMenuPick: "pin",
  });
  const second = await openWindow(context, "ws-2");
  await row(second, "가").click({ button: "right" });
  await expect(first.locator(".memo-pinned .memo-row")).toHaveCount(1);
});

test("an open memo stays pinned through its saves", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", "첫째") }, popupMenuPick: "pin" });
  await row(page, "가").click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await row(page, "가").click({ button: "right" });
  await expect(page.locator(".memo-pinned .memo-row")).toHaveCount(1);
  await page.locator(".cm-content").click();
  await page.keyboard.insertText("더");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoTextByFile("가.md")))
    .toContain("더");
  await expect(page.locator(".memo-pinned .memo-row")).toHaveCount(1);
});

const threeMemos = {
  a: fakeMemo("가.md", "첫째", { modifiedMs: 3 }),
  b: fakeMemo("나.md", "둘째", { modifiedMs: 2 }),
  c: fakeMemo("다.md", "셋째", { modifiedMs: 1 }),
};
const viewedOrder = {
  ...defaultFakeData().settings,
  sidebar: { preview: true, sort: "viewed-desc" as const },
};

test("the sort button picks one of six, the current one checked", async ({ page }) => {
  await start(page, { memos: threeMemos, popupMenuPick: "modified-asc" });
  await expect(names(page)).toHaveText(["가", "나", "다"]);
  await page.getByRole("button", { name: "정렬" }).click();
  await expect(names(page)).toHaveText(["다", "나", "가"]);
  expect(await lastMenu(page)).toEqual([
    { id: "modified-desc", text: "최근 수정순", checked: true },
    { id: "modified-asc", text: "오래된 수정순", checked: false },
    { id: "viewed-desc", text: "최근 조회순", checked: false },
    { id: "viewed-asc", text: "오래된 조회순", checked: false },
    { id: "name-asc", text: "이름순", checked: false },
    { id: "name-desc", text: "이름 역순", checked: false },
  ]);
  expect(await page.evaluate(() => window.__tote.backend.data.settings.sidebar.sort)).toBe(
    "modified-asc",
  );
  await page.evaluate(() => (window.__tote.backend.data.popupMenuPick = "name-desc"));
  await page.getByRole("button", { name: "정렬" }).click();
  await expect(names(page)).toHaveText(["다", "나", "가"]);
  expect((await lastMenu(page))?.find((item) => item.checked)?.id).toBe("modified-asc");
});

test("the viewed order follows what comes on show", async ({ page }) => {
  await start(page, { memos: threeMemos, settings: viewedOrder });
  await expect(names(page)).toHaveText(["가", "나", "다"]);
  await row(page, "다").click();
  await expect(names(page)).toHaveText(["다", "가", "나"]);
  await row(page, "나").click();
  await expect(names(page)).toHaveText(["나", "다", "가"]);
  // A click on a tab puts its memo first too.
  await page.locator(TAB, { hasText: "다" }).click();
  await expect(names(page)).toHaveText(["다", "나", "가"]);
  expect(await page.evaluate(() => window.__tote.backend.data.memoViewedCalls)).toEqual([
    "c",
    "b",
    "c",
  ]);
});

test("opening a memo under the viewed order re-sorts and keeps the scroll", async ({ page }) => {
  await start(page, { memos: many(200), settings: viewedOrder });
  const scroller = page.locator(".memo-scroller");
  await scroller.evaluate((el) => (el.scrollTop = 2500));
  await row(page, "메모 60").click();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoViewedCalls))
    .toEqual(["m60"]);
  // Opened, it went first: the row at the top of the list is it, out of view up there.
  await expect(names(page).first()).not.toHaveText("메모 60");
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(2500);
  await scroller.evaluate((el) => (el.scrollTop = 0));
  await expect(names(page).first()).toHaveText("메모 60");
});

test("a restored active tab is not counted as viewed", async ({ page }) => {
  await start(page, {
    memos: threeMemos,
    settings: viewedOrder,
    session: paneSession([[{ kind: "memo", memoId: "c" }]]),
  });
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("다");
  await expect(names(page)).toHaveText(["가", "나", "다"]);
  expect(await page.evaluate(() => window.__tote.backend.data.memoViewedCalls ?? [])).toEqual([]);
});

test("another window's view re-sorts this one", async ({ context }) => {
  const first = await startWindows(context, { memos: threeMemos, settings: viewedOrder });
  const second = await openWindow(context, "ws-2");
  await row(second, "다").click();
  await expect(names(first)).toHaveText(["다", "가", "나"]);
});

test("another window's pick of order applies here", async ({ context }) => {
  const first = await startWindows(context, { memos: threeMemos, popupMenuPick: "name-desc" });
  const second = await openWindow(context, "ws-2");
  await second.getByRole("button", { name: "정렬" }).click();
  await expect(names(first)).toHaveText(["다", "나", "가"]);
});

test("a memo row shows its preview under the name, 46px tall", async ({ page }) => {
  await start(page, {
    memos: {
      a: { ...fakeMemo("가.md", "제목\n본문 첫 줄"), preview: "본문 첫 줄" },
      b: fakeMemo("사진.png", ""),
    },
  });
  await expect(row(page, "가").locator(".memo-preview")).toHaveText("본문 첫 줄");
  await expect(row(page, "사진").locator(".memo-preview")).toHaveText("");
  const first = await row(page, "가").boundingBox();
  const second = await row(page, "사진").boundingBox();
  expect([first?.height, second?.height]).toEqual([46, 46]);
  // The virtual list places each row a preview row below the one before.
  expect(second!.y - first!.y).toBe(46);
});

test("turning the preview off in settings applies to every window at once", async ({ context }) => {
  const first = await startWindows(context, {
    memos: { a: { ...fakeMemo("가.md", "제목\n본문"), preview: "본문" } },
  });
  const second = await openWindow(context, "ws-2");
  await expect(row(second, "가").locator(".memo-preview")).toHaveText("본문");
  await menu(first, "settings");
  await settingsScreen(first).getByRole("tab", { name: "모양", exact: true }).click();
  const box = toggle(settingsScreen(first), "메모 목록에 내용 표시");
  await expect(box).toBeChecked();
  await flip(settingsScreen(first), "메모 목록에 내용 표시");
  for (const page of [first, second]) {
    await expect(row(page, "가").locator(".memo-preview")).toHaveCount(0);
    expect((await row(page, "가").boundingBox())?.height).toBe(28);
    expect(await page.locator(".memo-scroller .memo-rows").evaluate((el) => el.style.height)).toBe(
      "28px",
    );
  }
  expect(await first.evaluate(() => window.__tote.backend.data.settings.sidebar.preview)).toBe(
    false,
  );
});

const shoppingMemos = {
  a: fakeMemo("장보기.md", "장보기\n우유\n사과 두 개", { modifiedMs: 3 }),
  b: fakeMemo("사과 농장.md", "농장\n주소", { modifiedMs: 2 }),
  c: fakeMemo("할 일.md", "할 일\n청소", { modifiedMs: 1 }),
};
const filter = (page: Page) => page.getByPlaceholder("메모 검색");

test("the filter's placeholder is 메모 검색", async ({ page }) => {
  await start(page);
  await expect(filter(page)).toHaveAttribute("placeholder", "메모 검색");
});

test("title matches show at once and content matches 150ms after typing stops", async ({
  page,
}) => {
  await page.clock.install();
  await start(page, { memos: shoppingMemos });
  await page.clock.pauseAt(Date.now() + 60_000);
  await filter(page).fill("사과");
  await expect(names(page)).toHaveText(["사과 농장"]);
  await page.clock.runFor(149);
  await expect(names(page)).toHaveText(["사과 농장"]);
  expect(await page.evaluate(() => window.__tote.backend.data.memoFilterCalls ?? [])).toEqual([]);
  await page.clock.runFor(1);
  await expect(names(page)).toHaveText(["장보기", "사과 농장"]);
  const calls = await page.evaluate(() => window.__tote.backend.data.memoFilterCalls ?? []);
  expect(calls.map((call) => call.queries)).toEqual([["사과", "사과".normalize("NFD")]]);
});

test("a content match shows its line with the match marked", async ({ page }) => {
  await start(page, { memos: shoppingMemos });
  await filter(page).fill("사과");
  await expect(row(page, "장보기").locator(".memo-preview")).toHaveText("사과 두 개");
  await expect(row(page, "장보기").locator(".memo-preview mark")).toHaveText("사과");
  // Found by its name only: its own preview.
  await expect(row(page, "사과 농장").locator(".memo-preview")).toHaveText("주소");
});

test("with the preview off a content match stays one line", async ({ page }) => {
  await start(page, {
    memos: shoppingMemos,
    settings: { ...defaultFakeData().settings, sidebar: { preview: false, sort: "modified-desc" } },
  });
  await filter(page).fill("사과");
  await expect(names(page)).toHaveText(["장보기", "사과 농장"]);
  await expect(page.locator(".memo-preview")).toHaveCount(0);
  expect((await row(page, "장보기").boundingBox())?.height).toBe(28);
});

test("clicking a content match opens the memo at its first match", async ({ page }) => {
  await start(page, { memos: shoppingMemos });
  await filter(page).fill("두 개");
  await row(page, "장보기").click();
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("장보기");
  // Line 2 (0-based), column 3: 「장보기\n우유\n」 is 7 characters.
  await expect
    .poll(() => page.evaluate(() => window.__tote.app.view.state.selection.main.head))
    .toBe(7 + 3);
});

test("a memo found by its name only opens as before", async ({ page }) => {
  await start(page, { memos: shoppingMemos });
  await filter(page).fill("농장");
  await expect(names(page)).toHaveText(["사과 농장"]);
  await row(page, "사과 농장").click();
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("사과 농장");
  expect(await page.evaluate(() => window.__tote.app.view.state.selection.main.head)).toBe(0);
});

test("nothing matching says 검색 결과가 없습니다", async ({ page }) => {
  await start(page, { memos: shoppingMemos });
  await expect(page.locator(".memo-none")).toBeHidden();
  await filter(page).fill("없는 말");
  await expect(page.locator(".memo-none")).toHaveText("검색 결과가 없습니다");
  await filter(page).fill("");
  await expect(page.locator(".memo-none")).toBeHidden();
  await expect(names(page)).toHaveCount(3);
});

test("a newer query's ask makes the earlier one answer nothing", async ({ page }) => {
  await start(page, { memos: shoppingMemos, holdMemoFilter: true });
  await filter(page).fill("사과");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoFilterCalls?.length ?? 0))
    .toBe(1);
  await filter(page).fill("청소");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoFilterCalls?.length ?? 0))
    .toBe(2);
  await page.evaluate(() => window.__tote.backend.releaseMemoFilters());
  await expect(names(page)).toHaveText(["할 일"]);
  const calls = await page.evaluate(() => window.__tote.backend.data.memoFilterCalls ?? []);
  expect(calls[1].requestId).toBeGreaterThan(calls[0].requestId);
});

test("an earlier query's answer does not end the wait for the newer one", async ({ page }) => {
  await start(page, { memos: shoppingMemos, holdMemoFilter: true });
  await filter(page).fill("청소");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoFilterCalls?.length ?? 0))
    .toBe(1);
  await filter(page).fill("없는 말");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoFilterCalls?.length ?? 0))
    .toBe(2);
  await page.evaluate(() => window.__tote.backend.releaseMemoFilters(1));
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoFilterAnswers ?? 0))
    .toBe(1);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  // The newer ask is still out: nothing is said to match nothing yet.
  await expect(page.locator(".memo-none")).toBeHidden();
  await page.evaluate(() => window.__tote.backend.releaseMemoFilters());
  await expect(page.locator(".memo-none")).toBeVisible();
});

const filterCalls = (page: Page) =>
  page.evaluate(() => window.__tote.backend.data.memoFilterCalls?.length ?? 0);

test("a space after the query asks nothing new and keeps the content matches", async ({ page }) => {
  await page.clock.install();
  await start(page, { memos: shoppingMemos, holdMemoFilter: true });
  await page.clock.pauseAt(Date.now() + 60_000);
  await filter(page).fill("청소");
  await page.clock.runFor(150);
  await expect.poll(() => filterCalls(page)).toBe(1);
  // The same query once trimmed: past the wait, still the one ask.
  await filter(page).fill("청소 ");
  await page.clock.runFor(150);
  await page.evaluate(() => window.__tote.backend.releaseMemoFilters(1));
  await page.evaluate(() => window.__tote.backend.releaseMemoFilters());
  await expect(names(page)).toHaveText(["할 일"]);
  await expect(page.locator(".memo-none")).toBeHidden();
  expect(await filterCalls(page)).toBe(1);
});

test("an earlier ask of the same query does not stand for the latest one", async ({ page }) => {
  await start(page, { memos: shoppingMemos, holdMemoFilter: true });
  await filter(page).fill("청소");
  await expect.poll(() => filterCalls(page)).toBe(1);
  await filter(page).fill("청");
  await expect.poll(() => filterCalls(page)).toBe(2);
  await filter(page).fill("청소");
  await expect.poll(() => filterCalls(page)).toBe(3);
  // The first ask of 「청소」 was cancelled by the second: its answer is not the third's.
  await page.evaluate(() => window.__tote.backend.releaseMemoFilters(1));
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoFilterAnswers ?? 0))
    .toBe(1);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await expect(page.locator(".memo-none")).toBeHidden();
  await page.evaluate(() => window.__tote.backend.releaseMemoFilters());
  await expect(names(page)).toHaveText(["할 일"]);
  await expect(page.locator(".memo-none")).toBeHidden();
});

test("an answer that arrives after the filter is cleared is dropped", async ({ page }) => {
  await start(page, { memos: shoppingMemos, holdMemoFilter: true });
  await filter(page).fill("청소");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoFilterCalls?.length ?? 0))
    .toBe(1);
  await filter(page).fill("");
  await page.evaluate(() => window.__tote.backend.releaseMemoFilters());
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.memoFilterAnswers ?? 0))
    .toBe(1);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await expect(names(page)).toHaveText(["장보기", "사과 농장", "할 일"]);
  await expect(page.locator(".memo-hit")).toHaveCount(0);
});

test("the pinned zone filters by content too", async ({ page }) => {
  await start(page, {
    memos: { ...shoppingMemos, c: { ...shoppingMemos.c, pinned: true } },
  });
  await filter(page).fill("청소");
  await expect(page.locator(".memo-pinned .memo-row .memo-name")).toHaveText(["할 일"]);
  await expect(page.locator(".memo-pinned .memo-preview mark")).toHaveText("청소");
});

/** Holds the answer of the next `listMemos` — read at once, as the native side lists the folder
 * when it is asked — until the returned function is called. Later listings answer as usual. The
 * returned function comes back a task later: whatever the answer set off has run by then. */
async function holdListing(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const list = backend.listMemos.bind(backend);
    let held = false;
    backend.listMemos = async (...args) => {
      const answer = list(...args);
      if (held) return answer;
      held = true;
      await new Promise<void>((resolve) => Object.assign(window, { releaseListing: resolve }));
      return answer;
    };
  });
  return () =>
    page.evaluate(() => {
      (window as unknown as { releaseListing(): void }).releaseListing();
      return new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
}

const windowFocused = (page: Page) =>
  page.evaluate(() => void window.dispatchEvent(new Event("focus")));

test("a memo made while a listing is on its way stays in the list", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", "하나") } });
  const release = await holdListing(page);
  await windowFocused(page);
  await menu(page, "new-memo");
  await expect(names(page)).toHaveCount(2);
  await release();
  await expect(names(page)).toHaveCount(2);
});

test("a memo trashed while a listing is on its way stays out of the list", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", "하나"), b: fakeMemo("나.md", "둘") } });
  const release = await holdListing(page);
  await windowFocused(page);
  await page.evaluate(() => window.__tote.app.trashMemo("b"));
  await expect(names(page)).toHaveText(["가"]);
  await release();
  await expect(names(page)).toHaveText(["가"]);
});

test("a listing that answers after a later one does not undo it", async ({ page }) => {
  await start(page, { memos: { a: fakeMemo("가.md", "하나") } });
  const release = await holdListing(page);
  await windowFocused(page);
  // Another app adds 나: the listing that follows answers first.
  await page.evaluate(
    (memo) => {
      const { backend } = window.__tote;
      backend.data.memos.b = memo;
      backend.outside({
        kind: "workspace",
        changes: [{ kind: "added", id: "b", file: memo.file }],
      });
    },
    fakeMemo("나.md", "둘"),
  );
  await expect(names(page)).toHaveText(["가", "나"]);
  await release();
  await expect(names(page)).toHaveText(["가", "나"]);
});

// A save answers on its own time, and its answer puts the memo's new info in the list: the rows
// must not be made anew under a press, or the release finds another element and no click comes.
test("a row pressed as a save's answer comes in still opens when it is let go", async ({
  page,
}) => {
  await start(page, {
    memos: {
      a: fakeMemo("가.md", "하나", { modifiedMs: 5 }),
      b: fakeMemo("나.md", "둘", { modifiedMs: 3 }),
    },
  });
  await row(page, "가").click();
  await expect(page.locator(".cm-content")).toHaveText("하나");
  const release = await holdSaveAnswers(page);
  await page.keyboard.type("x");
  // Written, its answer held: the window has not heard of it.
  await expect.poll(() => memoWrites(page, "a")).toBe(1);
  const box = (await row(page, "나").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await release();
  await page.mouse.up();
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("나");
  await expect(page.locator(".cm-content")).toHaveText("둘");
});

/** Presses on `target`'s middle, lets the held save answers in (`release`), and lets go. */
async function pressThroughRedraw(
  page: Page,
  target: ReturnType<typeof row>,
  release: () => Promise<void>,
): Promise<void> {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await release();
  await page.mouse.up();
}

// The memo typed in is the top row, and typing past its first line changes its preview: its row
// is made anew by every save. The rows under it are the ones a person presses meanwhile.
test("a row under one a save's answer makes anew still opens when it is let go", async ({
  page,
}) => {
  await start(page, {
    memos: {
      a: fakeMemo("가.md", "하나\n둘째 줄", { modifiedMs: 5 }),
      b: fakeMemo("나.md", "둘", { modifiedMs: 3 }),
      c: fakeMemo("다.md", "셋", { modifiedMs: 1 }),
    },
  });
  await row(page, "가").click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(row(page, "가").locator(".memo-preview")).toHaveText("둘째 줄");
  await page.keyboard.press("Meta+ArrowDown");
  const release = await holdSaveAnswers(page);
  await page.keyboard.type("x");
  await expect.poll(() => memoWrites(page, "a")).toBe(1);
  await pressThroughRedraw(page, row(page, "다"), release);
  // The save's answer is in: 가's row shows the new line.
  await expect(row(page, "가").locator(".memo-preview")).toHaveText("둘째 줄x");
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("다");
  await expect(page.locator(".cm-content")).toHaveText("셋");
});

// A save moves its memo to the top of the list (the newest first). A row that keeps its place
// under that is still pressed; one pushed down from under the pointer is not — and the row that
// comes under the pointer in its place was never pressed, so nothing opens.
test("a row that keeps its place as the list is put in a new order still opens", async ({
  page,
}) => {
  await start(page, {
    memos: {
      b: fakeMemo("나.md", "둘", { modifiedMs: 5 }),
      a: fakeMemo("가.md", "하나", { modifiedMs: 3 }),
      c: fakeMemo("다.md", "셋", { modifiedMs: 1 }),
    },
  });
  await expect(names(page)).toHaveText(["나", "가", "다"]);
  await row(page, "가").click();
  await expect(page.locator(".cm-content")).toBeFocused();
  const release = await holdSaveAnswers(page);
  await page.keyboard.type("x");
  await expect.poll(() => memoWrites(page, "a")).toBe(1);
  await pressThroughRedraw(page, row(page, "다"), release);
  await expect(names(page)).toHaveText(["가", "나", "다"]);
  await expect(page.locator(ACTIVE_TITLE)).toHaveText("다");
});

test("a row pushed from under a press opens nothing, nor does the row that takes its place", async ({
  page,
}) => {
  await start(page, {
    memos: {
      b: fakeMemo("나.md", "둘", { modifiedMs: 5 }),
      c: fakeMemo("다.md", "셋", { modifiedMs: 4 }),
      a: fakeMemo("가.md", "하나", { modifiedMs: 3 }),
    },
  });
  await expect(names(page)).toHaveText(["나", "다", "가"]);
  await row(page, "가").click();
  await expect(page.locator(".cm-content")).toBeFocused();
  const release = await holdSaveAnswers(page);
  await page.keyboard.type("x");
  await expect.poll(() => memoWrites(page, "a")).toBe(1);
  // 다 is the second row; the save puts 가 first and 나 second, under the pointer.
  await pressThroughRedraw(page, row(page, "다"), release);
  await expect(names(page)).toHaveText(["가", "나", "다"]);
  // A click that was coming has come by the next task.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await expect(page.locator(TAB_TITLE)).toHaveText(["가"]);
});
