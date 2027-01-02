import { LONG_LINE_LIMIT } from "../../../src/app/docs";
import { fakeFile, fakeMemo } from "../../../src/backend/fake";
import { boxOf, dragSidebarTo, menu, start } from "../helpers";
import { expect, test } from "./parts";

// The sidebar's buttons, the workspace switcher and the searches drawn with React. What they do is
// switcher, sidebar-*, search and large-text*.spec.ts's, run with the part on too.

test.use({ parts: ["sidebar", "lists"] });

test("a tooltip or the switcher's menu leaves the window's layout where it is", async ({
  page,
}) => {
  await start(page, { memos: { m: fakeMemo("회의.md", "안건") } });
  const foot = page.locator(".sidebar-footer");
  const before = await foot.boundingBox();
  await page.getByRole("button", { name: "휴지통", exact: true }).hover();
  // Moved again: the first pointer after a load is not a hover to the part.
  await page.mouse.move(400, 300);
  await page.getByRole("button", { name: "휴지통", exact: true }).hover();
  await expect(page.getByRole("tooltip")).toHaveText("휴지통 (0개)");
  expect(await foot.boundingBox()).toEqual(before);
  await page.mouse.move(400, 300);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.locator(".ws-switcher-button").click();
  await expect(page.getByRole("menu")).toBeVisible();
  expect(await page.locator(".sidebar-footer").boundingBox()).toEqual(before);
});

test("the switcher marks this window's workspace and opens on it", async ({ page }) => {
  await start(page, { memos: { m: fakeMemo("회의.md", "안건") } });
  await page.locator(".ws-switcher-button").click();
  const current = page.getByRole("menuitemradio", { checked: true });
  await expect(current).toHaveCount(1);
  await expect(current).toBeFocused();
  await expect(page.getByRole("menuitem")).toHaveText(["새 워크스페이스…", "워크스페이스 관리…"]);
});

test("a workspace another window shows says so to a screen reader", async ({ page }) => {
  const listed = (name: string, windows: number) => ({
    name,
    path: `/fake/${name}`,
    open: windows > 0,
    windows,
    missing: false,
  });
  await start(page, { workspaces: [listed("메모", 1), listed("개인", 1), listed("가계부", 0)] });
  await page.locator(".ws-switcher-button").click();
  const named = (name: RegExp) => page.getByRole("menuitemradio", { name });
  await expect(named(/^개인 다른 창에서 열림/)).toBeVisible();
  await expect(named(/^가계부/)).toBeVisible();
  await expect(named(/다른 창에서 열림/)).toHaveCount(1);
});

test("the large text viewer's find field has one edge, and its row stays in a narrow window", async ({
  page,
}) => {
  await start(page, {
    files: { "/x/huge.log": fakeFile("x".repeat(LONG_LINE_LIMIT + 1)) },
    picks: ["/x/huge.log"],
  });
  await menu(page, "open-file");
  const find = page.getByRole("searchbox", { name: "파일에서 찾기" });
  await expect(find).toBeVisible();
  // The part draws the edge round the field and its icon.
  await expect(find).toHaveCSS("border-top-width", "0px");
  await page.setViewportSize({ width: 480, height: 320 });
  expect((await boxOf(find)).width).toBeGreaterThan(80);
  const next = await boxOf(page.getByRole("button", { name: "다음", exact: true }));
  expect(next.x + next.width).toBeLessThanOrEqual(480);
});

test("the search fields take the room a wider sidebar gives them", async ({ page }) => {
  await start(page, { memos: { m: fakeMemo("회의.md", "안건") } });
  await dragSidebarTo(page, 420);
  expect((await boxOf(page.getByPlaceholder("메모 검색"))).width).toBeGreaterThan(300);
  await menu(page, "search-workspace");
  expect((await boxOf(page.getByPlaceholder("워크스페이스 검색"))).width).toBeGreaterThan(300);
});
