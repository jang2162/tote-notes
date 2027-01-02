import type { Locator, Page } from "@playwright/test";

import type { FakeData } from "../../../src/backend/fake";
import { menu, nextWindow, quietErrors, start, startWindows } from "../helpers";
import { expect, openSection, test } from "./parts";

// 설정 › 워크스페이스 drawn with React (`ReorderList`): what workspace-settings.spec.ts and
// conveniences.spec.ts hold the plain section to, where the part does the same.

const listed = (
  name: string,
  patch: Partial<FakeData["workspaces"][number]> = {},
): FakeData["workspaces"][number] => ({
  name,
  path: `/fake/${name}`,
  open: false,
  windows: 0,
  missing: false,
  ...patch,
});

async function open(page: Page, patch: Partial<FakeData> = {}): Promise<Locator> {
  await start(page, {
    workspaces: [listed("업무", { open: true, windows: 1 }), listed("개인"), listed("가계부")],
    ...patch,
  });
  return openSection(page, "워크스페이스");
}

const rows = (dialog: Locator) =>
  dialog.getByRole("grid", { name: "워크스페이스 순서" }).getByRole("row");
const names = async (dialog: Locator) =>
  (await rows(dialog).allTextContents()).map((text) => /업무|개인|가계부|새 이름/.exec(text)?.[0]);
const saved = (page: Page) =>
  page.evaluate(() =>
    window.__tote.backend.data.workspaces.map(({ name, order, hidden }) => ({
      name,
      order,
      hidden: !!hidden,
    })),
  );

test("a row is moved with the keys, and the order is saved", async ({ page }) => {
  const dialog = await open(page);
  await expect.poll(() => names(dialog)).toEqual(["업무", "개인", "가계부"]);
  // To the grip by way of its row, as the keys and the mouse go: the list keeps the row they are on.
  // Focused straight from outside, it keeps the first row, and drawn again it gives that the keys.
  await rows(dialog).first().focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(rows(dialog).nth(2)).toBeFocused();
  await page.keyboard.press("Alt+Tab");
  await expect(grip(dialog, "가계부")).toBeFocused();
  // Each place it can land is named, from its own on.
  const place = (name: string) => dialog.getByRole("button", { name, exact: true });
  await page.keyboard.press("Enter");
  await expect(place("가계부 이후에 삽입")).toBeFocused();
  for (const above of ["개인 및 가계부 사이에", "업무 및 개인 사이에", "업무 이전에"]) {
    await page.keyboard.press("ArrowUp");
    await expect(place(`${above} 삽입`)).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect.poll(() => names(dialog)).toEqual(["가계부", "업무", "개인"]);
  await expect
    .poll(async () => (await saved(page)).map((each) => [each.name, each.order]).sort())
    .toEqual([
      ["가계부", 0],
      ["개인", 2],
      ["업무", 1],
    ]);
});

const grip = (dialog: Locator, name: string) =>
  rows(dialog).filter({ hasText: name }).locator('[slot="drag"]');
const shownKeys = (dialog: Locator) =>
  rows(dialog).evaluateAll((all) => all.map((row) => /⌃\d/.exec(row.textContent!)?.[0] ?? ""));

/** Takes row `name` by its grip to just inside the top of row `before`, the button still down.
 * No HTML5 drag reaches the page, as in the app, where wry takes them all. */
async function drag(page: Page, dialog: Locator, name: string, before: number): Promise<void> {
  await page.evaluate(() => {
    for (const type of ["dragenter", "dragover", "drop"])
      window.addEventListener(type, (event) => event.stopImmediatePropagation(), true);
  });
  const from = (await grip(dialog, name).boundingBox())!;
  const to = (await rows(dialog).nth(before).boundingBox())!;
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, to.y + 2, { steps: 8 });
}

test("a row is dragged by its grip, and the numbers show the order it would leave", async ({
  page,
}) => {
  const dialog = await open(page);
  await drag(page, dialog, "가계부", 0);
  // Not saved yet; the rows are where they were in the page, moved aside.
  await expect.poll(() => shownKeys(dialog)).toEqual(["⌃2", "⌃3", "⌃1"]);
  expect((await saved(page)).map((each) => each.order)).toEqual([undefined, undefined, undefined]);
  const tops = () =>
    rows(dialog).evaluateAll((all) => all.map((row) => row.getBoundingClientRect().top));
  // They slide aside: the numbers change before the rows are there.
  await expect
    .poll(async () => {
      const [first, second, dragged] = await tops();
      return dragged < first && first < second;
    })
    .toBe(true);
  await page.mouse.up();
  await expect.poll(() => names(dialog)).toEqual(["가계부", "업무", "개인"]);
  await expect.poll(() => shownKeys(dialog)).toEqual(["⌃1", "⌃2", "⌃3"]);
  await expect
    .poll(async () => (await saved(page)).find((each) => each.name === "가계부")?.order)
    .toBe(0);
});

test("a drag called off puts the row back, saves nothing and leaves the screen open", async ({
  page,
}) => {
  const dialog = await open(page);
  await drag(page, dialog, "가계부", 0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect.poll(() => shownKeys(dialog)).toEqual(["⌃1", "⌃2", "⌃3"]);
  await page.mouse.up();
  // Off the list's side it goes back too.
  await drag(page, dialog, "가계부", 0);
  await page.mouse.move(5, 300, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => names(dialog)).toEqual(["업무", "개인", "가계부"]);
  expect((await saved(page)).map((each) => each.order)).toEqual([undefined, undefined, undefined]);
  expect(
    await rows(dialog).evaluateAll((all) => all.map((row) => (row as HTMLElement).style.transform)),
  ).toEqual(["", "", ""]);
});

test("a hidden workspace gives up its number, and the box keeps the keys", async ({ page }) => {
  const dialog = await open(page);
  const box = dialog.getByRole("checkbox", { name: "업무 숨김" });
  await box.focus();
  await page.keyboard.press("Space");
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  await expect.poll(async () => (await saved(page))[0]).toMatchObject({ hidden: true });
  await expect(rows(dialog).nth(0)).not.toContainText("⌃");
  await expect(rows(dialog).nth(1)).toContainText("⌃1");
});

test("a save that fails says why and shows the saved order", async ({ page }) => {
  const dialog = await open(page);
  await page.evaluate(() => {
    window.__tote.backend.setWorkspaceOrder = () => Promise.reject(new Error("꽉 찼습니다"));
  });
  await dialog.getByRole("checkbox", { name: "개인 숨김" }).focus();
  await page.keyboard.press("Space");
  await expect(dialog.getByText("오류: 꽉 찼습니다")).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "개인 숨김" })).not.toBeChecked();
});

/** Picks `item` in the menu of the workspace `name`. */
async function pick(dialog: Locator, name: string, item: string): Promise<void> {
  await dialog.getByRole("button", { name: `${name} 메뉴` }).click();
  await dialog.page().getByRole("menuitem", { name: item }).click();
}

test("a closed workspace is renamed and trashed; an open one's menu is off", async ({ page }) => {
  await quietErrors(page, "workspace");
  const dialog = await open(page);
  await expect(dialog.getByRole("button", { name: "업무 메뉴" })).toBeDisabled();
  // Left with Esc, the menu alone closes, and the keys stay in the settings: on its row, or, when the
  // page is too busy to give them back in time, on the dialog (the part's doing).
  await dialog.getByRole("button", { name: "개인 메뉴" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["이름 바꾸기…", "휴지통으로 이동…"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await pick(dialog, "개인", "이름 바꾸기…");
  const asked = page.getByRole("dialog", { name: "워크스페이스 이름 바꾸기" });
  await expect(asked.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("새 이름");
  await page.keyboard.press("Enter");
  await expect(asked).toHaveCount(0);
  await expect.poll(() => names(dialog)).toEqual(["업무", "새 이름", "가계부"]);

  await pick(dialog, "가계부", "휴지통으로 이동…");
  const question = page.getByRole("alertdialog", { name: /‘가계부’ 워크스페이스를 휴지통으로/ });
  await expect(question.getByRole("button", { name: "취소" })).toBeFocused();
  await question.getByRole("button", { name: "휴지통으로 이동" }).click();
  await expect.poll(() => names(dialog)).toEqual(["업무", "새 이름"]);
});

test("a workspace without an id cannot be hidden and stays last; none at all says so", async ({
  page,
}) => {
  const dialog = await open(page, {
    workspaces: [listed("업무"), listed("개인", { orderable: false })],
  });
  await expect(dialog.getByRole("checkbox", { name: "개인 숨김" })).toBeDisabled();
  await page.evaluate(() => {
    window.__tote.backend.listWorkspaces = () => Promise.resolve([]);
  });
  await dialog.getByRole("tab", { name: "일반" }).click();
  await page.keyboard.press("Escape");
  await openSection(page, "워크스페이스");
  await expect(dialog.getByText("워크스페이스가 없습니다")).toBeVisible();
});

test("a row dragged past the ones without an id lands before them", async ({ page }) => {
  const dialog = await open(page, {
    workspaces: [listed("업무"), listed("개인"), listed("가계부", { orderable: false })],
  });
  await grip(dialog, "업무").hover();
  await page.mouse.down();
  const last = (await rows(dialog).nth(2).boundingBox())!;
  await page.mouse.move(last.x + 20, last.y + last.height + 30, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => names(dialog)).toEqual(["개인", "업무", "가계부"]);
});

test("another window's order is shown at once", async ({ context }) => {
  const first = await startWindows(context, {
    workspaces: [listed("업무", { open: true, windows: 1 }), listed("개인"), listed("가계부")],
  });
  const [second] = await Promise.all([nextWindow(first), menu(first, "new-window")]);
  const dialog = await openSection(second, "워크스페이스");
  await expect.poll(() => names(dialog)).toEqual(["업무", "개인", "가계부"]);
  await first.evaluate(() =>
    window.__tote.backend.setWorkspaceOrder(["/fake/가계부", "/fake/업무", "/fake/개인"], []),
  );
  await expect.poll(() => names(dialog)).toEqual(["가계부", "업무", "개인"]);
});

test("a new name already there, or a workspace opened meanwhile, is refused and said", async ({
  page,
}) => {
  const dialog = await open(page);
  const rename = async (to: string) => {
    await pick(dialog, "개인", "이름 바꾸기…");
    const prompt = page.getByRole("dialog", { name: "워크스페이스 이름 바꾸기" });
    await prompt.getByRole("textbox").fill(to);
    await page.keyboard.press("Enter");
    await expect(prompt).toHaveCount(0);
  };
  await rename("가계부");
  await expect(dialog.getByText("같은 이름이 이미 있습니다")).toBeVisible();
  await page.evaluate(() => {
    const listed = window.__tote.backend.data.workspaces.find((each) => each.name === "개인")!;
    Object.assign(listed, { open: true, windows: 1 });
  });
  await rename("새 이름");
  await expect(
    dialog.getByText(
      "열려 있는 워크스페이스입니다. 창을 닫거나 다른 워크스페이스로 전환한 뒤 다시 시도하세요.",
    ),
  ).toBeVisible();
  // Read again, the row says it is open now.
  await expect(rows(dialog).nth(1)).toContainText("열림");
});
