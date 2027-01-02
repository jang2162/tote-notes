import type { Locator, Page } from "@playwright/test";

import { defaultFakeData, fakeMemo } from "../../../src/backend/fake";
import { menu, nextWindow, openShopping, quietErrors, start, startWindows } from "../helpers";
import {
  cssVariable,
  expect,
  openSection,
  section,
  settingsDialog,
  switchBox,
  test,
  trackPatches,
} from "./parts";

// The settings screen drawn with React (src/ui-react/settings): what settings.spec.ts holds the
// plain one to, found by role and name.

const PKG = { name: "night", publisher: "someone", version: "1.0.0", displayName: "Night Theme" };
const NIGHT_AND_DAY = {
  packages: {
    "/pkg/night.vsix": {
      ...PKG,
      themes: [
        { label: "Night", uiTheme: "vs-dark", path: "night.json" },
        { label: "Day", uiTheme: "vs", path: "day.json" },
      ],
    },
  },
  picks: ["/pkg/night.vsix"],
  extensionFiles: {
    "someone.night/night.json": `{ "colors": { "editor.background": "#101820", "button.background": "#ff9f1c" } }`,
    "someone.night/day.json": `{ "colors": { "editor.background": "#fffff0", "button.background": "#7a1fa2" } }`,
  },
};

const settings = (page: Page) => page.evaluate(() => window.__tote.backend.data.settings);

test("the sections are tabs of a labelled dialog, and the last one seen is where it opens next", async ({
  page,
}) => {
  await start(page);
  await menu(page, "settings");
  await menu(page, "settings"); // A second ⌘, piles nothing.
  const dialog = settingsDialog(page);
  await expect(dialog).toHaveCount(1);
  await expect(dialog.getByRole("tab")).toHaveText([
    "일반",
    "워크스페이스",
    "모양",
    "단축키",
    "확장",
  ]);
  // The keys start on the section's tab: the arrows are the sections'.
  await expect(dialog.getByRole("tab", { name: "일반" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("tab", { selected: true })).toHaveText("모양");
  await expect(dialog.getByRole("combobox", { name: "테마" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await menu(page, "settings");
  await expect(dialog.getByRole("tab", { selected: true })).toHaveText("모양");
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("closed, the keys are the editor's from the next one on", async ({ page }) => {
  await openShopping(page);
  await menu(page, "settings");
  await expect(settingsDialog(page)).toBeVisible();
  // At once: nothing typed right after Esc is lost while the dialog goes.
  await page.keyboard.press("Escape");
  await page.keyboard.type("새 ");
  await expect(page.locator(".cm-content")).toHaveText("새 우유");
});

test("opened with the mouse, it gives the keys to the editor too", async ({ page }) => {
  await openShopping(page);
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await expect(settingsDialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-content")).toBeFocused();
});

test("menu commands do nothing behind it, and every subscription ends with it", async ({
  page,
}) => {
  await openShopping(page);
  const listening = () =>
    page.evaluate(() => {
      const app = window.__tote.app as unknown as Record<string, Set<unknown>>;
      return app.configListeners.size + app.workspaceListeners.size;
    });
  await menu(page, "settings");
  await expect.poll(listening).toBeGreaterThan(0);
  await menu(page, "new-memo");
  expect(await page.evaluate(() => Object.keys(window.__tote.backend.data.memos))).toEqual(["a"]);
  await page.keyboard.press("Escape");
  await expect.poll(listening).toBe(0);
});

test("a dialog of the window opens over it, takes the keys, and gives them back", async ({
  page,
}) => {
  await start(page);
  await menu(page, "settings");
  const dialog = settingsDialog(page);
  await dialog.getByRole("textbox", { name: "워크스페이스 루트" }).focus();
  // As the update question does: the window's own dialogs are still the plain ones.
  await page.evaluate(async () => {
    // @ts-expect-error the dev server's module, the one the page runs
    const { promptText } = await import("/src/ui/dialogs.ts");
    void promptText("무엇을 할까요?", "가");
  });
  const over = page.getByRole("dialog", { name: "무엇을 할까요?" });
  await expect(over.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("나");
  await expect(over.getByRole("textbox")).toHaveValue("나");
  await page.keyboard.press("Escape");
  await expect(over).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "워크스페이스 루트" })).toBeFocused();
});

test("each switch, picker and field saves its own setting at once", async ({ page }) => {
  await start(page);
  const patches = await trackPatches(page);
  const dialog = await openSection(page, "모양");
  await switchBox(dialog, "줄 번호 표시").click();
  await dialog.getByRole("combobox", { name: "들여쓰기" }).selectOption({ label: "탭" });
  const size = dialog.getByRole("spinbutton", { name: "글꼴 크기" });
  await size.fill("18");
  await size.press("Enter");
  const font = dialog.getByRole("textbox", { name: "글꼴" });
  await font.fill("Menlo");
  await font.press("Tab");
  await expect
    .poll(patches)
    .toEqual([
      { editorLineNumbers: false },
      { editorIndent: "tab" },
      { editorFontSize: 18 },
      { editorFontFamily: "Menlo" },
    ]);
  // Out of range is brought into it; empty goes back, and nothing is sent.
  await size.fill("30");
  await size.press("Enter");
  await expect(size).toHaveValue("24");
  await size.fill("");
  await size.press("Enter");
  await expect(size).toHaveValue("24");
  await size.fill("0");
  await size.press("Enter");
  await expect(size).toHaveValue("11");
  expect((await patches()).slice(4)).toEqual([{ editorFontSize: 24 }, { editorFontSize: 11 }]);
});

test("a save that fails is said under its own row, the switch goes back, and the same value goes out again", async ({
  page,
}) => {
  await start(page);
  const dialog = await openSection(page, "모양");
  const patches = await trackPatches(page, 2);
  const lineNumbers = dialog.getByRole("switch", { name: "줄 번호 표시" });
  await switchBox(dialog, "줄 번호 표시").click();
  await expect(dialog.getByText("오류: 디스크가 가득 찼습니다")).toHaveCount(1);
  await expect(lineNumbers).toBeChecked();
  await expect(lineNumbers).toHaveAccessibleDescription("오류: 디스크가 가득 찼습니다");

  const size = dialog.getByRole("spinbutton", { name: "글꼴 크기" });
  await size.fill("18");
  await size.press("Enter");
  await expect(size).toHaveAttribute("aria-invalid", "true");
  await size.press("Enter");
  await expect(size).not.toHaveAttribute("aria-invalid", "true");
  expect(await patches()).toEqual([
    { editorLineNumbers: false },
    { editorFontSize: 18 },
    { editorFontSize: 18 },
  ]);
  expect((await settings(page)).editor).toMatchObject({ lineNumbers: true, fontSize: 18 });
});

test("the root waits for 적용 or Enter, and a path not saved yet outlives the rest", async ({
  page,
}) => {
  await start(page, {
    roots: { current: "/Users/me/Notes", default: "/Users/me/.tote", defaultShown: "~/.tote" },
    picks: ["/Users/me/메모들"],
  });
  await menu(page, "settings");
  const dialog = settingsDialog(page);
  const root = dialog.getByRole("textbox", { name: "워크스페이스 루트" });
  await expect(root).toHaveAttribute("placeholder", "~/.tote");
  await dialog.getByRole("button", { name: "폴더 선택…" }).click();
  await expect(root).toHaveValue("/Users/me/메모들");
  expect(await page.evaluate(() => window.__tote.backend.data.folderStarts)).toEqual([
    "/Users/me/Notes",
  ]);
  await root.fill("~/아직");
  await section(dialog, "모양");
  await dialog.getByRole("combobox", { name: "테마" }).selectOption({ label: "다크" });
  await expect.poll(async () => (await settings(page)).theme.mode).toBe("dark");
  await section(dialog, "일반");
  await expect(root).toHaveValue("~/아직");
  expect((await settings(page)).workspaceRoot).toBeNull();
  await root.press("Enter");
  await expect.poll(async () => (await settings(page)).workspaceRoot).toBe("~/아직");
  await root.fill("~/적용");
  await dialog.getByRole("button", { name: "적용", exact: true }).click();
  await expect.poll(async () => (await settings(page)).workspaceRoot).toBe("~/적용");
});

test("the Enter that ends a Korean syllable saves nothing", async ({ page }) => {
  await start(page);
  const patches = await trackPatches(page);
  await menu(page, "settings");
  const root = settingsDialog(page).getByRole("textbox", { name: "워크스페이스 루트" });
  await root.fill("~/한");
  // As WebKit sends it: after `compositionend`, `isComposing` false, `keyCode` 229.
  await root.evaluate((input) =>
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }),
    ),
  );
  expect(await patches()).toEqual([]);
  await root.press("Enter");
  await expect.poll(patches).toEqual([{ workspaceRoot: "~/한" }]);
});

test("the trash's days: 0 goes back rather than up to 1, and off keeps them for when it is on again", async ({
  page,
}) => {
  await start(page);
  const patches = await trackPatches(page);
  await menu(page, "settings");
  const dialog = settingsDialog(page);
  const days = dialog.getByRole("spinbutton", { name: "보관 기간" });
  const auto = switchBox(dialog, "휴지통 자동 비우기");
  await expect(days).toHaveValue("60");
  await days.fill("0");
  await days.press("Enter");
  await expect(days).toHaveValue("60");
  expect(await patches()).toEqual([]);
  await days.fill("30");
  await days.press("Enter");
  await expect.poll(patches).toEqual([{ trashRetentionDays: 30 }]);
  await auto.click();
  await expect(days).toBeDisabled();
  await expect(days).toHaveValue("30");
  await auto.click();
  await expect(days).toBeEnabled();
  await expect
    .poll(patches)
    .toEqual([
      { trashRetentionDays: 30 },
      { trashRetentionDays: null },
      { trashRetentionDays: 30 },
    ]);
});

test("the days go on counting after a look at another section, or a switch flipped at once", async ({
  page,
}) => {
  await start(page, {
    settings: { ...defaultFakeData().settings, trash: { retentionDays: 300 } },
  });
  const patches = await trackPatches(page);
  await menu(page, "settings");
  const dialog = settingsDialog(page);
  const auto = switchBox(dialog, "휴지통 자동 비우기");
  await auto.click();
  await section(dialog, "모양");
  await section(dialog, "일반");
  await expect(dialog.getByRole("switch", { name: "휴지통 자동 비우기" })).not.toBeChecked();
  await auto.click();
  await expect.poll(patches).toEqual([{ trashRetentionDays: null }, { trashRetentionDays: 300 }]);
  // The backend is slow: the switch is off before the days typed were ever read back.
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const save = backend.patchSettings.bind(backend);
    backend.patchSettings = async (patch) => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return save(patch);
    };
  });
  await dialog.getByRole("spinbutton", { name: "보관 기간" }).fill("90");
  await auto.click();
  await auto.click();
  await expect
    .poll(async () => (await patches()).slice(2))
    .toEqual([
      { trashRetentionDays: 90 },
      { trashRetentionDays: null },
      { trashRetentionDays: 90 },
    ]);
});

test("a value typed is saved when another section is pressed", async ({ page }) => {
  await start(page);
  const patches = await trackPatches(page);
  const dialog = await openSection(page, "모양");
  await dialog.getByRole("spinbutton", { name: "글꼴 크기" }).fill("18");
  await section(dialog, "일반");
  await dialog.getByRole("spinbutton", { name: "보관 기간" }).fill("45");
  await section(dialog, "모양");
  await dialog.getByRole("textbox", { name: "글꼴" }).fill("Menlo");
  await section(dialog, "확장");
  await expect
    .poll(patches)
    .toEqual([{ editorFontSize: 18 }, { trashRetentionDays: 45 }, { editorFontFamily: "Menlo" }]);
});

test("the Esc that cancels a Korean syllable does not close the screen", async ({ page }) => {
  await start(page);
  await menu(page, "settings");
  const root = settingsDialog(page).getByRole("textbox", { name: "워크스페이스 루트" });
  await root.fill("~/한");
  await root.evaluate((input) =>
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await expect(root).toHaveValue("~/한");
  await page.keyboard.press("Escape");
  await expect(settingsDialog(page)).toHaveCount(0);
});

test("a screen React cannot draw is the plain one, and the window is not left locked", async ({
  page,
}) => {
  await quietErrors(page, "React settings screen", "undefined");
  await openShopping(page);
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const read = backend.settings.bind(backend);
    let broken = true;
    backend.settings = async () => {
      const { updates, ...rest } = await read();
      const settings = broken ? rest : { ...rest, updates };
      broken = false;
      return settings as Awaited<ReturnType<typeof read>>;
    };
  });
  await menu(page, "settings");
  await expect(page.locator(".modal.settings")).toBeVisible();
  await page.keyboard.press("Escape");
  await menu(page, "new-memo");
  await expect(page.getByRole("tablist", { name: "열린 문서" }).getByRole("tab")).toHaveCount(2);
});

test("another window's change is shown, and its fields are not sent back", async ({ context }) => {
  const first = await startWindows(context);
  const [second] = await Promise.all([nextWindow(first), menu(first, "new-window")]);
  const dialog = await openSection(first, "모양");
  await expect(dialog.getByRole("spinbutton", { name: "글꼴 크기" })).toHaveValue("14");
  await second.evaluate(() => window.__tote.backend.patchSettings({ editorFontSize: 20 }));
  await expect(dialog.getByRole("spinbutton", { name: "글꼴 크기" })).toHaveValue("20");
});

test("an installed theme colours the React parts the moment it is picked", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await start(page, { memos: { a: fakeMemo("회의.md", "# 회의") }, ...NIGHT_AND_DAY });
  const dialog = await openSection(page, "확장");
  await dialog.getByRole("button", { name: "파일에서 설치…" }).click();
  await expect(dialog.getByRole("switch", { name: "Night Theme" })).toBeChecked();
  await section(dialog, "모양");
  const picker = dialog.getByRole("combobox", { name: "테마" });
  await expect(picker.locator("optgroup option")).toHaveText(["Night", "Day", "Light+", "Dark+"]);
  const drawn = async () => [
    await cssVariable(page, "--ui-bg"),
    await cssVariable(page, "--ui-accent"),
    await page.evaluate(() => document.documentElement.dataset.uiTheme),
  ];
  await picker.selectOption({ label: "Night" });
  await expect.poll(drawn).toEqual(["#101820", "#ff9f1c", "dark"]);
  // Not the variables alone: a switch that is on is painted in the accent.
  await expect
    .poll(() =>
      switchBox(dialog, "줄 번호 표시").evaluate((label) =>
        [...label.querySelectorAll("*")].map((el) => getComputedStyle(el).backgroundColor),
      ),
    )
    .toContain("rgb(255, 159, 28)");
  await picker.selectOption({ label: "Day" });
  await expect.poll(drawn).toEqual(["#fffff0", "#7a1fa2", "light"]);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(drawn).toEqual(["#fffff0", "#7a1fa2", "light"]);
  await picker.selectOption({ label: "자동" });
  await expect.poll(async () => (await drawn())[2]).toBe("dark");
  await expect.poll(() => cssVariable(page, "--ui-bg")).toBe(await cssVariable(page, "--bg"));
});

test("an extension is installed, replaced, switched off and removed, each asked where it cannot be undone", async ({
  page,
}) => {
  await start(page, {
    packages: { "/pkg/night.vsix": PKG, "/pkg/night2.vsix": { ...PKG, version: "2.0.0" } },
    picks: ["/pkg/night.vsix", "/pkg/night2.vsix"],
    problems: [{ path: "/ext/broken@1.0.0", message: "package.json을 불러오지 못했습니다" }],
  });
  const dialog = await openSection(page, "확장");
  await expect(dialog.getByRole("listitem")).toHaveText([
    "/ext/broken@1.0.0: package.json을 불러오지 못했습니다",
  ]);
  await dialog.getByRole("button", { name: "파일에서 설치…" }).click();
  await expect(dialog.getByText("someone.night@1.0.0")).toBeVisible();
  await dialog.getByRole("button", { name: "파일에서 설치…" }).click();
  const replace = page.getByRole("dialog", { name: /설치된 someone.night 1.0.0 확장을 교체/ });
  await replace.getByRole("button", { name: "교체" }).click();
  await expect(dialog.getByText("someone.night@2.0.0")).toBeVisible();
  const on = dialog.getByRole("switch", { name: "Night Theme" });
  await switchBox(dialog, "Night Theme").click();
  await expect
    .poll(async () => (await settings(page)).extensions.disabled)
    .toEqual(["someone.night"]);
  await expect(on).not.toBeChecked();

  // Two questions within half a second are one to the part (`useConfirm`): the second would give the
  // keys back to what opened the first.
  await page.waitForTimeout(600);
  // Called off with Esc, the question alone closes, and the keys are its button's again.
  const remove = dialog.getByRole("button", { name: "Night Theme 제거" });
  await remove.focus();
  await page.keyboard.press("Enter");
  const question = page.getByRole("alertdialog", { name: "‘Night Theme’ 확장을 제거할까요?" });
  await expect(question.getByRole("button", { name: "취소" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(remove).toBeFocused();
  await remove.click();
  await question.getByRole("button", { name: "제거" }).click();
  await expect(dialog.getByText("someone.night@2.0.0")).toHaveCount(0);

  await dialog.getByText("기본 확장 우선").click();
  await expect(dialog.getByRole("radio", { name: "기본 확장 우선" })).toBeChecked();
  await expect.poll(async () => (await settings(page)).extensions.precedence).toBe("bundled");
});

test("nothing in a section is cut or pushed out of the dialog, in a narrow window too", async ({
  page,
}) => {
  await start(page, {
    packages: {
      "/pkg/night.vsix": { ...PKG, displayName: "이름이 아주 긴 밤하늘 테마 묶음 확장" },
    },
    picks: ["/pkg/night.vsix"],
    settings: { ...defaultFakeData().settings, shortcuts: { "new-memo": "CmdOrCtrl+Shift+M" } },
  });
  const dialog = await openSection(page, "확장");
  await dialog.getByRole("button", { name: "파일에서 설치…" }).click();
  await expect(dialog.getByText("someone.night@1.0.0")).toBeVisible();
  for (const width of [1200, 390]) {
    await page.setViewportSize({ width, height: 700 });
    for (const name of ["일반", "워크스페이스", "모양", "단축키", "확장"]) {
      await section(dialog, name);
      const over = await dialog.getByRole("tabpanel").evaluate((panel) => {
        const right = panel.getBoundingClientRect().right;
        const out = [...panel.querySelectorAll("button, input, label, select")].filter(
          (el) => el.getClientRects().length > 0 && el.getBoundingClientRect().right > right + 0.5,
        );
        return [panel.scrollWidth - panel.clientWidth, ...out.map((el) => el.textContent)];
      });
      expect(over, `${name} ${width}`).toEqual([0]);
    }
  }
});

test("the bundled extensions have nothing to press, a broken one is listed, and precedence is a radio", async ({
  page,
}) => {
  await start(page, {
    problems: [{ path: "/ext/broken@1.0.0", message: "package.json을 불러오지 못했습니다" }],
  });
  const dialog = await openSection(page, "확장");
  // Folded, with how many there are: nothing in there can be changed.
  const bundled = dialog.getByRole("button", { name: /^기본 확장/ });
  await expect(bundled).toHaveAttribute("aria-expanded", "false");
  await expect(bundled).toContainText(/\d/);
  await expect(dialog.getByText("Tote Notes 기본 테마")).toBeHidden();
  await bundled.click();
  await expect(dialog.getByText("Tote Notes 기본 테마")).toBeVisible();
  await expect(dialog.getByRole("switch")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /제거/ })).toHaveCount(0);
  await expect(dialog.getByRole("listitem")).toHaveText([
    "/ext/broken@1.0.0: package.json을 불러오지 못했습니다",
  ]);
  await expect(dialog.getByRole("radio", { name: "직접 설치한 확장 우선" })).toBeChecked();
  await dialog.getByRole("radio", { name: "직접 설치한 확장 우선" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "기본 확장 우선" })).toBeChecked();
  await expect.poll(async () => (await settings(page)).extensions.precedence).toBe("bundled");
});

test("the version is there, and 업데이트 확인 is the menu's own check, whose find is asked about over the settings", async ({
  page,
}) => {
  await start(page, { version: "1.4.0" });
  const dialog = await openSection(page, "일반");
  await expect(dialog.getByText("Tote Notes 1.4.0", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "업데이트 확인" }).click();
  expect(await page.evaluate(() => window.__tote.backend.data.menuCommandRuns)).toEqual([
    "check-updates",
  ]);
  await page.evaluate(() =>
    window.__tote.backend.offerUpdate({ version: "1.5.0", current: "1.4.0", notes: null }),
  );
  const offer = page.getByRole("dialog", { name: /1\.5\.0/ });
  await expect(offer.getByRole("button", { name: "나중에" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(offer).toHaveCount(0);
  await expect(dialog).toBeVisible();

  // A command refused is said where it was asked for.
  await page.evaluate(() => {
    window.__tote.backend.runMenuCommand = () => Promise.reject(new Error("창을 찾을 수 없습니다"));
  });
  await dialog.getByRole("button", { name: "업데이트 확인" }).click();
  await expect(dialog.getByText("오류: 창을 찾을 수 없습니다")).toBeVisible();
});

test("the tote command is installed from the settings, which say where", async ({ page }) => {
  await start(page);
  const dialog = await openSection(page, "일반");
  await expect(dialog.getByText("터미널에서 글이나 파일을 바로 메모로 엽니다.")).toBeVisible();
  // Only looked at so far.
  expect(await page.evaluate(() => window.__tote.backend.data.cliInstalls ?? 0)).toBe(0);
  await dialog.getByRole("button", { name: "설치", exact: true }).click();
  await expect(dialog.getByText("/usr/local/bin/tote에 설치했습니다.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "다시 설치" })).toBeVisible();
  // Opened again it is a fact, not news.
  await section(dialog, "모양");
  await section(dialog, "일반");
  await expect(dialog.getByText("/usr/local/bin/tote에 설치되어 있습니다.")).toBeVisible();
  expect(await page.evaluate(() => window.__tote.backend.data.cliInstalls)).toBe(1);
});

test("in the home folder, the tote command comes with the line a shell may need", async ({
  page,
}) => {
  await start(page, {
    cli: { state: "installed", at: "/Users/me/.local/bin/tote", onPath: false },
  });
  const dialog = await openSection(page, "일반");
  await expect(
    dialog.getByText("/Users/me/.local/bin/tote에 설치되어 있습니다.", { exact: false }),
  ).toBeVisible();
  await expect(dialog.getByText('export PATH="$HOME/.local/bin:$PATH"')).toBeVisible();
});

test("another program's tote is named, and looked at again when the window comes back", async ({
  page,
}) => {
  await start(page, { cli: { state: "taken", at: "/usr/local/bin/tote" } });
  const dialog = await openSection(page, "일반");
  await expect(
    dialog.getByText(
      "/usr/local/bin/tote에 Tote Notes가 만들지 않은 파일이 있어 설치할 수 없습니다.",
    ),
  ).toBeVisible();
  const install = dialog.getByRole("button", { name: "설치", exact: true });
  await expect(install).toBeDisabled();
  await page.evaluate(() => {
    window.__tote.backend.data.cli = { state: "missing" };
    window.dispatchEvent(new Event("focus"));
  });
  await expect(install).toBeEnabled();
  // Put there again since: found out by installing.
  await page.evaluate(() => {
    const { backend } = window.__tote;
    backend.data.cli = { state: "taken", at: "/usr/local/bin/tote" };
  });
  await install.click();
  await expect(dialog.getByText(/만들지 않은 파일이 있어 설치할 수 없습니다/)).toBeVisible();
  await expect(install).toBeDisabled();
});

test("a tote command that could not be installed says why", async ({ page }) => {
  await start(page, { cliFails: "Tote Notes.app에서 실행할 때만 설치할 수 있습니다" });
  const dialog = await openSection(page, "일반");
  await dialog.getByRole("button", { name: "설치", exact: true }).click();
  await expect(
    dialog.getByText("설치하지 못했습니다: Tote Notes.app에서 실행할 때만 설치할 수 있습니다"),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "설치", exact: true })).toBeEnabled();
});

const addTheme = (dialog: Locator) => dialog.getByRole("button", { name: "파일에서 설치…" });
const themeNow = async (page: Page) => (await settings(page)).theme.mode;

test("테마 추가 installs a theme and draws with it, naming the one before", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await start(page, {
    ...NIGHT_AND_DAY,
    packages: {
      "/pkg/night.vsix": { ...PKG, themes: [NIGHT_AND_DAY.packages["/pkg/night.vsix"].themes[0]] },
    },
  });
  const dialog = await openSection(page, "모양");
  await expect(
    dialog.getByText("VS Code 테마 파일(.vsix, .zip)을 설치하고 바로 적용합니다."),
  ).toBeVisible();
  await addTheme(dialog).click();
  await expect(
    dialog.getByText("‘Night’ 테마를 설치하고 적용했습니다. 이전 테마는 ‘자동’입니다."),
  ).toBeVisible();
  await expect.poll(() => cssVariable(page, "--ui-bg")).toBe("#101820");
  const picker = dialog.getByRole("combobox", { name: "테마" });
  await expect(picker.locator("option:checked")).toHaveText("Night");
  // Back to it, one pick away; what was said of the install is over then.
  await picker.selectOption({ label: "자동" });
  await expect.poll(() => themeNow(page)).toBe("auto");
  await expect(dialog.getByText(/설치하고 적용했습니다/)).toHaveCount(0);
});

test("of several themes the one like the screen now is drawn, and the rest are to be picked", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await start(page, NIGHT_AND_DAY);
  const dialog = await openSection(page, "모양");
  await addTheme(dialog).click();
  await expect(
    dialog.getByText(
      "테마 2개를 설치하고 ‘Day’ 테마를 적용했습니다. 다른 테마는 위에서 선택하세요. 이전 테마는 ‘자동’입니다.",
    ),
  ).toBeVisible();
  expect(await themeNow(page)).toEqual({ extension: "someone.night", label: "Day" });
});

test("an extension without a theme, and a file that is none, leave the theme as it is", async ({
  page,
}) => {
  await start(page, {
    packages: { "/pkg/lang.vsix": { ...PKG, name: "lang", displayName: "Some Language" } },
    picks: ["/pkg/lang.vsix", "/pkg/none.vsix"],
  });
  const dialog = await openSection(page, "모양");
  await addTheme(dialog).click();
  await expect(
    dialog.getByText("‘Some Language’ 확장을 설치했습니다. 이 확장에는 테마가 없습니다."),
  ).toBeVisible();
  await addTheme(dialog).click();
  await expect(dialog.getByText("확장 패키지를 불러오지 못했습니다")).toBeVisible();
  // Nothing picked in the file dialog: as it was.
  await addTheme(dialog).click();
  await expect(addTheme(dialog)).toBeEnabled();
  expect(await themeNow(page)).toBe("auto");
});

test("a theme whose file cannot be read is not drawn with", async ({ page }) => {
  await start(page, { ...NIGHT_AND_DAY, extensionFiles: {} });
  const dialog = await openSection(page, "모양");
  await addTheme(dialog).click();
  await expect(
    dialog.getByText(
      /‘(Night|Day)’ 테마를 불러오지 못했습니다\. 사용하던 테마를 그대로 사용합니다\./,
    ),
  ).toBeVisible();
  expect(await themeNow(page)).toBe("auto");
});

test("a theme installed again is asked about, switched on, and stays the one in use", async ({
  page,
}) => {
  const night = NIGHT_AND_DAY.packages["/pkg/night.vsix"];
  const installed = { id: "someone.night", version: "1.0.0", displayName: "Night Theme" };
  const base = defaultFakeData().settings;
  await page.emulateMedia({ colorScheme: "light" });
  await start(page, {
    ...NIGHT_AND_DAY,
    packages: { "/pkg/night.vsix": { ...night, version: "2.0.0" } },
    picks: ["/pkg/night.vsix", "/pkg/night.vsix"],
    userExtensions: [
      { ...installed, source: "user", enabled: false, path: "/fake/night", modified: 1 },
    ],
    settings: {
      ...base,
      theme: { mode: { extension: "someone.night", label: "Night" } },
      extensions: { ...base.extensions, disabled: ["someone.night"] },
    },
  });
  const dialog = await openSection(page, "모양");
  await addTheme(dialog).click();
  const replace = page.getByRole("dialog", { name: /설치된 someone.night 1.0.0 확장을 교체/ });
  await replace.getByRole("button", { name: "취소" }).click();
  await expect(addTheme(dialog)).toBeEnabled();
  expect((await settings(page)).extensions.disabled).toEqual(["someone.night"]);
  await page.waitForTimeout(600);
  await addTheme(dialog).click();
  await replace.getByRole("button", { name: "교체" }).click();
  // Not Day, though the screen is light: Night is what was picked.
  await expect(dialog.getByText(/‘Night’ 테마를 적용했습니다/)).toBeVisible();
  expect((await settings(page)).extensions.disabled).toEqual([]);
  expect(await themeNow(page)).toEqual({ extension: "someone.night", label: "Night" });
  await expect.poll(() => cssVariable(page, "--ui-bg")).toBe("#101820");
});
