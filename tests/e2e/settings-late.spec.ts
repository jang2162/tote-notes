import { expect, test, type Page } from "@playwright/test";

import { defaultFakeData, fakeMemo } from "../../src/backend/fake";
import type { Settings } from "../../src/backend/types";
import { menu, settingsScreen, start, toggle } from "./helpers";

// A read of the settings that was under way as another change was saved: its answer, from before
// that change, comes after it.

type Call = "settings" | "workspaceRoots";
type Held = Record<Call, (() => void)[]>;

/** Holds every answer to `call`, as it was when asked for, from now on. */
const hold = (page: Page, call: Call) =>
  page.evaluate((name) => {
    const { backend } = window.__tote;
    const read = backend[name].bind(backend) as () => Promise<object>;
    const own = window as unknown as { held?: Held };
    const held = (own.held ??= { settings: [], workspaceRoots: [] });
    Object.assign(backend, {
      [name]: async () => {
        const answer = structuredClone(await read());
        await new Promise<void>((resolve) => held[name].push(resolve));
        return answer;
      },
    });
  }, call);

const waiting = (page: Page, call: Call) =>
  page.evaluate((name) => (window as unknown as { held: Held }).held[name].length, call);

/** Lets the answers to `call` held now go, the oldest first and what each sets off run. */
const letGo = (page: Page, call: Call) =>
  page.evaluate(async (name) => {
    for (const answer of (window as unknown as { held: Held }).held[name].splice(0)) {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }, call);

/** Lets every answer go until no read is under way. */
async function settle(page: Page): Promise<void> {
  for (let quiet = 0; quiet < 3;) {
    const left = (await waiting(page, "settings")) + (await waiting(page, "workspaceRoots"));
    quiet = left === 0 ? quiet + 1 : 0;
    await letGo(page, "settings");
    await letGo(page, "workspaceRoots");
    await page.waitForTimeout(20);
  }
}

/** Leaves a read of the settings screen on its way, once `change` is made: it alone asks for
 * `workspaceRoots`, together with the settings. The window's own read, which the screen's next one
 * waits for, is held from then on, so no newer read takes its place. */
async function leaveRead(page: Page, change: () => Promise<void>): Promise<void> {
  await hold(page, "workspaceRoots");
  await change();
  await expect.poll(() => waiting(page, "workspaceRoots")).toBeGreaterThan(0);
  await hold(page, "settings");
}

const saved = (page: Page): Promise<Settings> =>
  page.evaluate(() => window.__tote.backend.data.settings);

async function open(page: Page, section: string) {
  await start(page, {
    settings: { ...defaultFakeData().settings, trash: { retentionDays: 60 } },
  });
  await menu(page, "settings");
  const dialog = settingsScreen(page);
  await dialog.getByRole("tab", { name: section, exact: true }).click();
  return dialog;
}

const FIELDS = [
  {
    name: "글꼴 크기",
    section: "모양",
    input: "editorFontSize",
    first: "12",
    second: "14",
    of: (settings: Settings) => String(settings.editor.fontSize),
  },
  {
    name: "글꼴",
    section: "모양",
    input: "editorFontFamily",
    first: "Menlo",
    second: "Monaco",
    of: (settings: Settings) => settings.editor.fontFamily,
  },
  {
    name: "보관 기간",
    section: "일반",
    input: "trashRetentionDays",
    first: "30",
    second: "90",
    of: (settings: Settings) => String(settings.trash.retentionDays),
  },
];

for (const { name, section, input, first, second, of } of FIELDS) {
  test(`${name}: the value before last, typed again, is saved over a late read of it`, async ({
    page,
  }) => {
    const dialog = await open(page, section);
    const field = dialog.locator(`input[name=${input}]`);
    const type = async (value: string) => {
      await field.fill(value);
      await field.press("Enter");
    };
    await leaveRead(page, () => type(first));
    await type(second);
    await expect.poll(async () => of(await saved(page))).toBe(second);
    await letGo(page, "workspaceRoots");
    await expect(field).toHaveValue(second);
    await type(first);
    await settle(page);
    await expect(field).toHaveValue(first);
    expect(of(await saved(page))).toBe(first);
  });
}

test("a switch and a choice stay as picked over a late read", async ({ page }) => {
  const dialog = await open(page, "모양");
  const on = toggle(dialog, "줄 번호 표시");
  const indent = dialog.locator("select[name=editorIndent]");
  const press = async () => {
    await on.focus();
    await page.keyboard.press("Space");
  };
  await indent.selectOption("spaces-4");
  await expect.poll(async () => (await saved(page)).editor.indent).toBe("spaces-4");
  await leaveRead(page, press);
  await press();
  await indent.selectOption("tab");
  await expect.poll(async () => (await saved(page)).editor.indent).toBe("tab");
  await letGo(page, "workspaceRoots");
  await expect(on).toBeChecked();
  await expect(indent).toHaveValue("tab");
  await settle(page);
  await expect(on).toBeChecked();
  await expect(indent).toHaveValue("tab");
  expect((await saved(page)).editor).toMatchObject({ lineNumbers: true, indent: "tab" });
});

test("a setting turned off and on again before it is read leaves the editor with it", async ({
  page,
}) => {
  await start(page, { memos: { a: fakeMemo("가.txt", "하나\n둘") } });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await expect(page.locator(".cm-lineNumbers")).toBeVisible();
  await hold(page, "settings");
  await page.evaluate(async () => {
    const { backend } = window.__tote;
    await backend.patchSettings({ editorLineNumbers: false, editorWrap: false });
    await backend.patchSettings({ editorLineNumbers: true, editorWrap: true });
  });
  await expect.poll(() => waiting(page, "settings")).toBe(2);
  // One at a time, the older first.
  await letGo(page, "settings");
  await settle(page);
  await expect(page.locator(".cm-lineNumbers")).toBeVisible();
  await expect(page.locator(".cm-content")).toHaveClass(/cm-lineWrapping/);
});

test("a save refused leaves what was saved before it, and the same value goes out again", async ({
  page,
}) => {
  const dialog = await open(page, "모양");
  const field = dialog.locator("input[name=editorFontSize]");
  await leaveRead(page, async () => {
    await field.fill("12");
    await field.press("Enter");
  });
  await page.evaluate(() => {
    const { backend } = window.__tote;
    const save = backend.patchSettings.bind(backend);
    backend.patchSettings = () => {
      backend.patchSettings = save;
      return Promise.reject(new Error("디스크가 가득 찼습니다"));
    };
  });
  await field.fill("14");
  await field.press("Enter");
  await letGo(page, "workspaceRoots");
  await settle(page);
  await expect(field).toHaveValue("14");
  expect((await saved(page)).editor.fontSize).toBe(12);
  await field.press("Enter");
  await expect.poll(async () => (await saved(page)).editor.fontSize).toBe(14);
  await settle(page);
  await expect(field).toHaveValue("14");
});
