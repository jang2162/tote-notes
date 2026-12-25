import { expect, test, type Locator, type Page } from "@playwright/test";

import { LONG_LINE_LIMIT } from "../../src/app/docs";
import { fakeFile, fakeMemo } from "../../src/backend/fake";
import { DEFAULT_EDITOR_SETTINGS } from "../../src/backend/types";
import {
  CONFIRM,
  CONFIRM_BUTTON,
  TAB,
  flip,
  menu,
  nextWindow,
  paneSession,
  plainSettingsOnly,
  ready,
  settingsScreen,
  start,
  startWindows,
  toggle,
} from "./helpers";

const PKG = { name: "night", publisher: "someone", version: "1.0.0", displayName: "Night Theme" };

/** Opens the settings screen and picks the section whose tab reads `name`. */
async function openSection(page: Page, name: string): Promise<Locator> {
  await menu(page, "settings");
  const panel = settingsScreen(page);
  await section(panel, name);
  return panel;
}

async function section(panel: Locator, name: string): Promise<void> {
  await panel.getByRole("tab", { name, exact: true }).click();
}

test("the settings screen shows the root, the themes and the extensions, and saves changes", async ({
  page,
}) => {
  plainSettingsOnly();
  await start(page);
  await menu(page, "settings");
  const panel = settingsScreen(page);
  await expect(panel.getByRole("tab")).toHaveText([
    "일반",
    "워크스페이스",
    "모양",
    "단축키",
    "확장",
  ]);
  await expect(panel.locator("input[name=workspaceRoot]")).toHaveValue("");
  await panel.locator("input[name=workspaceRoot]").fill("~/노트");
  await panel.getByRole("button", { name: "적용", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.workspaceRoot))
    .toBe("~/노트");
  // No notes under the root and the update switch (user request 2026-11-02); the update channel's,
  // asked for with it (2026-12-26), is the one there is.
  await expect(panel.locator("#settings-panel-general .settings-note")).toHaveText([
    /^시험을 선택하면/,
  ]);
  await section(panel, "모양");
  await panel.getByRole("combobox", { name: "테마" }).selectOption({ label: "다크" });
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.theme.mode))
    .toBe("dark");
  await section(panel, "확장");
  await expect(panel.locator(".extension-row")).toHaveText([
    /Tote Notes 기본 언어/,
    /Tote Notes 마크다운 미리보기/,
    /Tote Notes 미디어 뷰어/,
    /Tote Notes 기본 테마/,
  ]);
  await expect(panel.locator(".extension-row input[type=checkbox]")).toHaveCount(0); // bundled: no switch
  await expect(panel.locator(".extension-row button")).toHaveCount(0); // bundled: no remove
});

test("installing, replacing, disabling and removing a user extension", async ({ page }) => {
  plainSettingsOnly();
  await start(page, {
    packages: { "/pkg/night.vsix": PKG, "/pkg/night2.vsix": { ...PKG, version: "2.0.0" } },
    picks: ["/pkg/night.vsix", "/pkg/night2.vsix"],
  });
  const panel = await openSection(page, "확장");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  const row = panel.locator(".extension-row", { hasText: "Night Theme" });
  await expect(row).toContainText("someone.night@1.0.0");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  await expect(page.locator(CONFIRM)).toContainText(
    "설치된 someone.night 1.0.0 확장을 교체할까요?",
  );
  await page.locator(CONFIRM_BUTTON, { hasText: "교체" }).click();
  await expect(row).toContainText("someone.night@2.0.0");
  await row.locator("input[type=checkbox]").uncheck();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.extensions.disabled))
    .toEqual(["someone.night"]);
  await row.locator("input[type=checkbox]").check();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.extensions.disabled))
    .toEqual([]);
  await row.locator("button", { hasText: "제거" }).click();
  await page.locator(CONFIRM_BUTTON, { hasText: "제거" }).click();
  await expect(panel.locator(".extension-row", { hasText: "Night Theme" })).toHaveCount(0);
});

test("precedence is a radio and problems are listed", async ({ page }) => {
  plainSettingsOnly();
  await start(page);
  const panel = await openSection(page, "확장");
  await panel.locator("input[name=precedence][value=bundled]").check();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.extensions.precedence))
    .toBe("bundled");
  await expect(panel.locator(".extension-problems")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("the update check switch saves updates.autoCheck", async ({ page }) => {
  await start(page);
  const panel = await openSection(page, "일반");
  const box = toggle(panel, "실행할 때 업데이트 확인");
  await expect(box).toBeChecked();
  await flip(panel, "실행할 때 업데이트 확인");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.updates))
    .toEqual({ autoCheck: false, channel: "stable" });
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await openSection(page, "일반");
  await expect(toggle(settingsScreen(page), "실행할 때 업데이트 확인")).not.toBeChecked();
});

test("the update channel is under the update check, stable until preview is picked", async ({
  page,
}) => {
  await start(page);
  const panel = await openSection(page, "일반");
  const channel = panel.getByRole("combobox", { name: "업데이트 채널" });
  await expect(channel).toHaveValue("stable");
  await expect(channel.locator("option")).toHaveText(["정식", "시험"]);
  await expect(panel).toContainText("더 높은 정식 버전이 나올 때까지");
  const check = (await toggle(panel, "실행할 때 업데이트 확인").boundingBox())!;
  const next = (await toggle(panel, "메뉴 막대에 아이콘 표시").boundingBox())!;
  const box = (await channel.boundingBox())!;
  expect(box.y).toBeGreaterThan(check.y);
  expect(box.y).toBeLessThan(next.y);

  await channel.selectOption("시험");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.updates))
    .toEqual({ autoCheck: true, channel: "preview" });
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await openSection(page, "일반");
  await expect(settingsScreen(page).getByRole("combobox", { name: "업데이트 채널" })).toHaveValue(
    "preview",
  );
});

test("Escape closes only the confirmation on top of the settings screen", async ({ page }) => {
  plainSettingsOnly();
  await start(page, {
    packages: { "/pkg/night.vsix": PKG },
    picks: ["/pkg/night.vsix"],
  });
  const panel = await openSection(page, "확장");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  await panel.locator(".extension-row", { hasText: "Night Theme" }).locator("button").click();
  await expect(page.locator(CONFIRM)).toBeVisible();
  // Every modal is a labelled one, not only the settings screen.
  await expect(
    page.getByRole("dialog", { name: "‘Night Theme’ 확장을 제거할까요?" }),
  ).toHaveAttribute("aria-modal", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator(CONFIRM)).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Night Theme", { exact: true })).toBeVisible();
});

test("installing an extension makes the next file read its language files again", async ({
  page,
}) => {
  await start(page, {
    memos: { a: fakeMemo("a.sh", "echo a"), b: fakeMemo("b.sh", "echo b") },
    packages: { "/pkg/night.vsix": PKG },
    picks: ["/pkg/night.vsix"],
  });
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const read = backend.readExtensionFile.bind(backend);
    (window as unknown as { configReads: string[] }).configReads = [];
    backend.readExtensionFile = (...args) => {
      const [, path] = args;
      if (path.startsWith("language-configuration/"))
        (window as unknown as { configReads: string[] }).configReads.push(path);
      return read(...args);
    };
  });
  const reads = () =>
    page.evaluate(() => (window as unknown as { configReads: string[] }).configReads.length);
  await page.locator(".memo-row", { hasText: "a" }).first().click();
  await expect.poll(reads).toBeGreaterThan(0);
  const before = await reads();
  const panel = await openSection(page, "확장");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  await expect(panel.getByText("Night Theme", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".memo-row", { hasText: "b" }).first().click();
  await expect.poll(reads).toBeGreaterThan(before);
});

// A language file cut by a reload says nothing about the file: the page that is leaving does not
// warn about it (src/core/leaving.ts), one that stays does.
for (const leaving of [false, true]) {
  test(`a language configuration that cannot be read ${leaving ? "is not warned about while the page is leaving" : "is warned about"}`, async ({
    page,
  }) => {
    const warnings: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "warning") warnings.push(message.text());
    });
    await start(page, { memos: { a: fakeMemo("a.sh", "echo a") } });
    await page.evaluate((unload) => {
      const backend = window.__tote.backend;
      const read = backend.readExtensionFile.bind(backend);
      (window as unknown as { cut: number }).cut = 0;
      backend.readExtensionFile = (...args) => {
        if (!args[1].startsWith("language-configuration/")) return read(...args);
        (window as unknown as { cut: number }).cut++;
        return Promise.reject(new TypeError("Load failed"));
      };
      if (unload) dispatchEvent(new Event("pagehide"));
    }, leaving);
    await page.locator(".memo-row", { hasText: "a" }).first().click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { cut: number }).cut))
      .toBeGreaterThan(0);
    const own = () => warnings.filter((text) => text.includes("language configuration of"));
    if (!leaving) await expect.poll(() => own().length).toBe(1);
    // Every read has settled, so a warning it was going to give has been given: exactly one, or
    // none while leaving.
    await page.evaluate(() => Promise.all(window.__tote.app.languageConfigs.values()));
    expect(own()).toHaveLength(leaving ? 0 : 1);
  });
}

test("a manifest problem is listed with its path", async ({ page }) => {
  plainSettingsOnly();
  await start(page, {
    problems: [{ path: "/ext/broken@1.0.0", message: "package.json을 불러오지 못했습니다" }],
  });
  await openSection(page, "확장");
  const problems = page.locator(".modal.settings .extension-problems");
  await expect(problems).toBeVisible();
  await expect(problems.locator("li")).toHaveText([
    "/ext/broken@1.0.0: package.json을 불러오지 못했습니다",
  ]);
});

test("an unsaved root survives another setting being saved", async ({ page }) => {
  await start(page);
  await menu(page, "settings");
  const panel = settingsScreen(page);
  await panel.locator("input[name=workspaceRoot]").fill("~/아직");
  await section(panel, "모양");
  await panel.getByRole("combobox", { name: "테마" }).selectOption({ label: "다크" });
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.theme.mode))
    .toBe("dark");
  await section(panel, "일반");
  await expect(panel.locator("input[name=workspaceRoot]")).toHaveValue("~/아직");
  expect(await page.evaluate(() => window.__tote.backend.data.settings.workspaceRoot)).toBeNull();
});

test("saving a theme keeps a switch flipped a moment before", async ({ page }) => {
  await start(page, {
    userExtensions: [
      {
        id: "someone.night",
        version: "1.0.0",
        displayName: "Night Theme",
        source: "user",
        enabled: true,
        path: "/x",
      },
    ],
  });
  const panel = await openSection(page, "확장");
  await expect(panel.getByText("Night Theme", { exact: true })).toBeVisible();
  // The backend takes the switch; the screen has not heard of it when the theme is saved.
  await page.evaluate(async () => {
    const backend = window.__tote.backend;
    const handlers = (backend as unknown as { handlers: { config: (() => void)[] } }).handlers
      .config;
    const held = handlers.splice(0);
    await backend.setExtensionEnabled("someone.night", false);
    handlers.push(...held);
  });
  await section(panel, "모양");
  await panel.getByRole("combobox", { name: "테마" }).selectOption({ label: "라이트" });
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.theme.mode))
    .toBe("light");
  expect(
    await page.evaluate(() => window.__tote.backend.data.settings.extensions.disabled),
  ).toEqual(["someone.night"]);
});

// One FakeBackend cannot back two pages, so the other window is the test writing the backend's
// settings itself — once, at the next settings read, which is where a screen that reads the
// whole settings and writes them back would pick up the old value.
test("two settings screens do not undo each other", async ({ page }) => {
  plainSettingsOnly();
  await start(page);
  const panel = await openSection(page, "확장");
  await expect(panel.locator(".extension-row").first()).toBeVisible();
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const read = backend.settings.bind(backend);
    let otherWindowSaved = false;
    backend.settings = async (...args) => {
      const current = await read(...args);
      if (!otherWindowSaved) {
        otherWindowSaved = true;
        backend.data.settings.workspaceRoot = "~/다른 창";
      }
      return current;
    };
  });
  await section(panel, "모양");
  await panel.getByRole("combobox", { name: "테마" }).selectOption({ label: "다크" });
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.theme.mode))
    .toBe("dark");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.workspaceRoot))
    .toBe("~/다른 창");
});

test("a second ⌘, does not pile a second settings screen", async ({ page }) => {
  await start(page);
  await menu(page, "settings");
  await menu(page, "settings");
  await expect(settingsScreen(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(settingsScreen(page)).toHaveCount(0);
});

test("a theme an older build saved for an appearance is neither offered nor drawn", async ({
  page,
}) => {
  // Kept in settings.json, not read (spec 「테마」).
  const theme = {
    mode: "dark" as const,
    light: { extension: "tote.themes", label: "Dark+" },
    dark: { extension: "tote.themes", label: "Light+" },
  };
  await start(page, {
    settings: {
      workspaceRoot: null,
      theme,
      extensions: { disabled: [], precedence: "user" },
      editor: { ...DEFAULT_EDITOR_SETTINGS },
      updates: { autoCheck: true },
      sidebar: { preview: true, sort: "modified-desc" },
      trash: { retentionDays: 60 },
    },
  });
  const panel = await openSection(page, "모양");
  const shown = panel.getByRole("tabpanel");
  // The one theme picker, and the editor's indent picker: no picker for an appearance.
  await expect(shown.getByRole("combobox")).toHaveCount(2);
  await expect(shown.getByRole("combobox", { name: "들여쓰기" })).toHaveCount(1);
  await expect(shown.getByRole("combobox", { name: "테마" })).toHaveValue("dark");
  await expect(shown.getByRole("combobox", { name: "테마" }).locator("option")).toHaveText([
    "자동",
    "라이트",
    "다크",
    "Light+",
    "Dark+",
  ]);
  // Dark+, the default dark theme: its editor.background, not Light+'s white.
  await expect
    .poll(() => page.evaluate(() => window.__tote.app.theme.active.info?.label))
    .toBe("Dark+");
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
});

test("a theme a user extension brings changes nothing drawn until it is picked, though its precedence puts it first", async ({
  page,
}) => {
  const themes = [
    { label: "Night", uiTheme: "vs-dark", path: "night.json" },
    { label: "Day", uiTheme: "vs", path: "day.json" },
  ];
  await start(page, {
    packages: { "/pkg/night.vsix": { ...PKG, themes } },
    picks: ["/pkg/night.vsix"],
    extensionFiles: {
      "someone.night/night.json": `{ "colors": { "editor.background": "#000000" } }`,
      "someone.night/day.json": `{ "colors": { "editor.background": "#fffff0" } }`,
    },
  });
  const panel = await openSection(page, "모양");
  await panel.getByRole("combobox", { name: "테마" }).selectOption({ label: "다크" });
  await expect
    .poll(() => page.evaluate(() => window.__tote.app.theme.active.info?.label))
    .toBe("Dark+");
  await section(panel, "확장");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  await expect(panel.getByText("Night Theme", { exact: true })).toBeVisible();
  // The window has read the registry with Night and Day ahead of the bundled themes (precedence
  // 「user」, the default), and the refresh after it is done.
  await expect
    .poll(() => page.evaluate(() => window.__tote.app.registry.themes.map((t) => t.label)))
    .toEqual(["Night", "Day", "Light+", "Dark+"]);
  const drawn = () =>
    page.evaluate(async () => {
      await window.__tote.app.theme.refresh();
      return [
        window.__tote.app.theme.active.info?.label,
        getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().toLowerCase(),
      ];
    });
  expect(await drawn()).toEqual(["Dark+", "#1e1e1e"]);
  await section(panel, "모양");
  await panel.getByRole("combobox", { name: "테마" }).selectOption({ label: "라이트" });
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.theme.mode))
    .toBe("light");
  expect(await drawn()).toEqual(["Light+", "#ffffff"]);
});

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
    "someone.night/night.json": `{ "colors": { "editor.background": "#000000" } }`,
    "someone.night/day.json": `{ "colors": { "editor.background": "#fffff0" } }`,
  },
};

/** The `--bg` the page is drawn with. */
const pageBg = (page: Page) =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().toLowerCase(),
  );

test("a theme picked from an installed extension is drawn whatever the OS, in an open preview too", async ({
  page,
}) => {
  await start(page, { memos: { a: fakeMemo("회의.md", "# 회의 준비") }, ...NIGHT_AND_DAY });
  await page.emulateMedia({ colorScheme: "light" });
  await page.locator(".memo-row", { hasText: "회의" }).click();
  await menu(page, "toggle-preview");
  const preview = page.frameLocator("iframe.viewer-frame").locator("html");
  await expect(preview.locator("h1")).toHaveText("회의 준비");
  const previewBg = () =>
    preview.evaluate((html) =>
      getComputedStyle(html).getPropertyValue("--bg").trim().toLowerCase(),
    );
  await expect.poll(previewBg).toBe("#ffffff");
  const drawnAs = () => page.evaluate(() => document.documentElement.dataset.appearance);

  const panel = await openSection(page, "확장");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  await expect(panel.getByText("Night Theme", { exact: true })).toBeVisible();
  await section(panel, "모양");
  const picker = panel.getByRole("combobox", { name: "테마" });
  // In the registry's order: the user's extension first (precedence 「user」, the default).
  await expect(picker.locator("optgroup option")).toHaveText(["Night", "Day", "Light+", "Dark+"]);
  await picker.selectOption({ label: "Night" });
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.theme.mode))
    .toEqual({ extension: "someone.night", label: "Night" });
  await expect.poll(() => pageBg(page)).toBe("#000000");
  await expect.poll(drawnAs).toBe("dark");
  await expect.poll(previewBg).toBe("#000000");
  await expect(picker.locator("option:checked")).toHaveText("Night");
  // The OS turning dark and back does not take the page with it.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => pageBg(page)).toBe("#000000");
  await expect.poll(drawnAs).toBe("dark");

  await page.emulateMedia({ colorScheme: "dark" });
  await picker.selectOption({ label: "Day" });
  await expect.poll(() => pageBg(page)).toBe("#fffff0");
  await expect.poll(drawnAs).toBe("light");
  await expect.poll(previewBg).toBe("#fffff0");
  // A mode again: the bundled default of it, as before.
  await picker.selectOption({ label: "자동" });
  await expect.poll(() => pageBg(page)).toBe("#1e1e1e");
  await expect.poll(previewBg).toBe("#1e1e1e");
});

test("switching the picked theme's extension off draws as auto and keeps the pick; on, it is back", async ({
  page,
}) => {
  await start(page, NIGHT_AND_DAY);
  await page.emulateMedia({ colorScheme: "light" });
  const panel = await openSection(page, "확장");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  await expect(panel.getByText("Night Theme", { exact: true })).toBeVisible();
  // Its one on/off: 「활성」 on the plain screen, by the extension's name on React's.
  const enabled = panel.getByRole("checkbox").or(panel.getByRole("switch"));
  const press = async () => {
    await enabled.focus();
    await page.keyboard.press("Space");
  };
  await section(panel, "모양");
  const picker = panel.getByRole("combobox", { name: "테마" });
  await picker.selectOption({ label: "Night" });
  await expect.poll(() => pageBg(page)).toBe("#000000");

  await section(panel, "확장");
  await press();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.extensions.disabled))
    .toEqual(["someone.night"]);
  // As auto: the OS appearance's bundled theme.
  await expect.poll(() => pageBg(page)).toBe("#ffffff");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => pageBg(page)).toBe("#1e1e1e");
  const night = { extension: "someone.night", label: "Night" };
  expect(await page.evaluate(() => window.__tote.backend.data.settings.theme.mode)).toEqual(night);
  await section(panel, "모양");
  await expect(picker.locator("option:checked")).toHaveText("Night (찾을 수 없음, 자동 사용 중)");
  await expect(picker.locator("option:checked")).toBeDisabled();
  await expect(picker.locator("optgroup option")).toHaveText([
    "Light+",
    "Dark+",
    "Night (찾을 수 없음, 자동 사용 중)",
  ]);

  await section(panel, "확장");
  await press();
  await expect.poll(() => pageBg(page)).toBe("#000000");
  await section(panel, "모양");
  await expect(picker.locator("option:checked")).toHaveText("Night");
  await expect(picker.locator("optgroup option")).toHaveText(["Night", "Day", "Light+", "Dark+"]);
  expect(await page.evaluate(() => window.__tote.backend.data.settings.theme.mode)).toEqual(night);
});

test("the root field shows the default root, and its folder dialog opens at the root in use", async ({
  page,
}) => {
  // `~/.tote` is hidden: a dialog left to start where it last was cannot be walked into it.
  await start(page, {
    roots: { current: "/Users/me/Notes", default: "/Users/me/.tote", defaultShown: "~/.tote" },
    picks: ["/Users/me/메모들"],
  });
  await menu(page, "settings");
  const root = settingsScreen(page).locator("input[name=workspaceRoot]");
  await expect(root).toHaveAttribute("placeholder", "~/.tote");
  await settingsScreen(page).getByRole("button", { name: "폴더 선택…" }).click();
  await expect(root).toHaveValue("/Users/me/메모들");
  // The root in use, not the default: the settings name another one.
  expect(await page.evaluate(() => window.__tote.backend.data.folderStarts)).toEqual([
    "/Users/me/Notes",
  ]);
});

test("a folder dialog that fails says so instead of vanishing", async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    window.__tote.backend.pickFolder = () => Promise.reject(new Error("dialog failed"));
  });
  await menu(page, "settings");
  await settingsScreen(page).getByRole("button", { name: "폴더 선택…" }).click();
  await expect(settingsScreen(page)).toContainText("dialog failed");
});

// Replacing an extension with the same version installs a new folder; what was read from the
// old one is as stale as after any other change.
test("replacing an extension with the same version makes the next file read again", async ({
  page,
}) => {
  await start(page, {
    memos: { a: fakeMemo("a.sh", "echo a"), b: fakeMemo("b.sh", "echo b") },
    packages: { "/pkg/night.vsix": PKG },
    picks: ["/pkg/night.vsix", "/pkg/night.vsix"],
  });
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const read = backend.readExtensionFile.bind(backend);
    (window as unknown as { configReads: string[] }).configReads = [];
    backend.readExtensionFile = (...args) => {
      const [, path] = args;
      if (path.startsWith("language-configuration/"))
        (window as unknown as { configReads: string[] }).configReads.push(path);
      return read(...args);
    };
  });
  const reads = () =>
    page.evaluate(() => (window as unknown as { configReads: string[] }).configReads.length);
  const panel = await openSection(page, "확장");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  await expect(panel.getByText("Night Theme", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".memo-row", { hasText: "a" }).first().click();
  await expect.poll(reads).toBeGreaterThan(0);
  const before = await reads();
  await openSection(page, "확장");
  await panel.locator("button", { hasText: "파일에서 설치…" }).click();
  await page.getByRole("button", { name: "교체", exact: true }).click();
  await expect(page.getByRole("button", { name: "교체", exact: true })).toHaveCount(0);
  await expect(panel.getByText("Night Theme", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".memo-row", { hasText: "b" }).first().click();
  await expect.poll(reads).toBeGreaterThan(before);
});

const lineMemos = {
  a: fakeMemo("가.md", "첫째\n둘째", { modifiedMs: 4 }),
  b: fakeMemo("나.md", "셋째", { modifiedMs: 3 }),
  c: fakeMemo("다.md", "넷째", { modifiedMs: 2 }),
  d: fakeMemo("라.md", "다섯째", { modifiedMs: 1 }),
};

/** What the settings screen does for another window: save, then the backend's change event. */
async function patch(page: Page, patch: object): Promise<void> {
  await page.evaluate(async (change) => {
    const backend = window.__tote.backend;
    await backend.patchSettings(change);
  }, patch);
}

test("line numbers show by default and switch off in every tab and window", async ({ context }) => {
  const first = await startWindows(context, {
    memos: lineMemos,
    session: paneSession([
      [
        { kind: "memo", memoId: "a" },
        { kind: "memo", memoId: "c" },
      ],
      [{ kind: "memo", memoId: "b" }],
    ]),
  });
  await expect(first.locator(".cm-lineNumbers")).toHaveCount(2);
  await patch(first, { editorLineNumbers: false });
  await expect(first.locator(".cm-lineNumbers")).toHaveCount(0);
  // The hidden tab was reconfigured too, not only the two on screen.
  await first.locator(".pane").first().locator(TAB, { hasText: "다" }).click();
  await expect(first.locator(".cm-content", { hasText: "넷째" })).toBeVisible();
  await expect(first.locator(".cm-lineNumbers")).toHaveCount(0);
  await patch(first, { editorLineNumbers: true });
  await expect(first.locator(".cm-lineNumbers")).toHaveCount(2);
  await patch(first, { editorLineNumbers: false });
  const [second] = await Promise.all([nextWindow(first), menu(first, "new-window")]);
  await second.locator(".memo-row", { hasText: "라" }).click();
  await expect(second.locator(".cm-content")).toContainText("다섯째");
  await expect(second.locator(".cm-lineNumbers")).toHaveCount(0);
});

test("line numbers switch in a window whose tabs include a viewer that has no editor state", async ({
  page,
}) => {
  // The sandboxed viewer's probe of its parent is reported as a SecurityError, whenever it runs.
  const errors: Error[] = [];
  page.on("pageerror", (error) => error.name !== "SecurityError" && errors.push(error));
  await start(page, {
    memos: lineMemos,
    files: { "/x/사진.png": fakeFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47])) },
    picks: ["/x/사진.png"],
    session: paneSession([[{ kind: "memo", memoId: "a" }]]),
  });
  await menu(page, "open-file");
  await expect(page.locator("iframe.viewer-frame")).toHaveCount(1);
  await patch(page, { editorLineNumbers: false });
  // The memo tab behind the viewer was reconfigured and nothing threw on the viewer.
  await page.locator(TAB, { hasText: "가" }).click();
  await expect(page.locator(".cm-content")).toContainText("첫째");
  await expect(page.locator(".cm-lineNumbers")).toHaveCount(0);
  await patch(page, { editorLineNumbers: true });
  await expect(page.locator(".cm-lineNumbers")).toHaveCount(1);
  expect(errors).toEqual([]);
});

// The change event is the backend's to every window (`broadcast_config`), not only the saver's.
test("line numbers switch off in a window that was open before the change", async ({ context }) => {
  const first = await startWindows(context, {
    memos: lineMemos,
    session: paneSession([[{ kind: "memo", memoId: "a" }]]),
  });
  const [second] = await Promise.all([nextWindow(first), menu(first, "new-window")]);
  await second.locator(".memo-row", { hasText: "라" }).click();
  await expect(second.locator(".cm-content")).toContainText("다섯째");
  await expect(first.locator(".cm-lineNumbers")).toHaveCount(1);
  await expect(second.locator(".cm-lineNumbers")).toHaveCount(1);
  await patch(first, { editorLineNumbers: false });
  await expect(first.locator(".cm-lineNumbers")).toHaveCount(0);
  await expect(second.locator(".cm-lineNumbers")).toHaveCount(0);
});

test("the editor font size follows the setting but the large text viewer stays at 14px", async ({
  page,
}) => {
  await start(page, { memos: lineMemos, picks: ["/x/huge.log"] });
  await page.evaluate(
    (data) => {
      const backend = window.__tote.backend as unknown as {
        storage: { save(text: string): void };
        data: { files: Record<string, string> };
      };
      backend.storage = { save: () => {} };
      backend.data.files["/x/huge.log"] = data;
    },
    fakeFile("L".repeat(LONG_LINE_LIMIT + 1)),
  );
  await page.locator(".memo-row", { hasText: "가" }).click();
  const size = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize);
  await expect.poll(() => size(".cm-scroller")).toBe("14px");
  await patch(page, { editorFontSize: 18 });
  await expect.poll(() => size(".cm-scroller")).toBe("18px");
  await menu(page, "open-file");
  await expect(page.locator(".large-text")).toBeVisible();
  expect(await size(".large-text-scroller")).toBe("14px");
  await patch(page, { editorFontFamily: "Courier" });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.style.getPropertyValue("--editor-font")),
    )
    .toBe("Courier, var(--large-text-font)");
  await patch(page, { editorFontFamily: "" });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.style.getPropertyValue("--editor-font")),
    )
    .toBe("");
  // A value CSS cannot read bare is quoted, as one family no one has: the last one is not kept,
  // and the default font stands behind it.
  await patch(page, { editorFontFamily: '"Fira' });
  await patch(page, { editorFontFamily: "Fira Code; color: red" });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.style.getPropertyValue("--editor-font")),
    )
    .toBe('"Fira Code; color: red", var(--large-text-font)');
});

test("settings open on 일반 and remember the last section in the window", async ({ page }) => {
  await start(page);
  await menu(page, "settings");
  const panel = settingsScreen(page);
  const selected = panel.locator("[role=tab][aria-selected=true]");
  await expect(selected).toHaveText("일반");
  await expect(panel.getByRole("tabpanel")).toHaveCount(1);
  await expect(panel.locator("input[name=workspaceRoot]")).toBeVisible();
  await section(panel, "모양");
  await expect(selected).toHaveText("모양");
  await expect(panel.getByRole("tabpanel")).toHaveCount(1);
  await expect(panel.locator("input[name=workspaceRoot]")).toBeHidden();
  await expect(panel.locator("select[name=themeMode]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await menu(page, "settings");
  await expect(selected).toHaveText("모양");
  await expect(panel.locator("select[name=themeMode]")).toBeVisible();
  await section(panel, "단축키");
  await panel.getByRole("button", { name: "닫기", exact: true }).click();
  await menu(page, "settings");
  await expect(selected).toHaveText("단축키");
  // Only the window keeps it: the page loaded again starts on 일반.
  await page.keyboard.press("Escape");
  await page.reload();
  await ready(page);
  await menu(page, "settings");
  await expect(selected).toHaveText("일반");
});

test("the editor section saves line numbers, font size and font at once", async ({ page }) => {
  plainSettingsOnly();
  await start(page);
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const patchSettings = backend.patchSettings.bind(backend);
    (window as unknown as { patches: object[] }).patches = [];
    backend.patchSettings = (...args) => {
      (window as unknown as { patches: object[] }).patches.push(...args);
      return patchSettings(...args);
    };
  });
  const patches = () => page.evaluate(() => (window as unknown as { patches: object[] }).patches);
  const editor = () => page.evaluate(() => window.__tote.backend.data.settings.editor);
  const panel = await openSection(page, "모양");
  const lineNumbers = panel.getByLabel("줄 번호 표시");
  const size = panel.getByLabel("글꼴 크기");
  const font = panel.getByLabel("글꼴", { exact: true });
  await expect(lineNumbers).toBeChecked();
  await expect(size).toHaveValue("14");
  await expect(size).toHaveAttribute("min", "11");
  await expect(size).toHaveAttribute("max", "24");
  await expect(font).toHaveValue("");
  await expect(font).toHaveAttribute("placeholder", "기본 글꼴");

  await lineNumbers.uncheck();
  await expect
    .poll(editor)
    .toEqual({ ...DEFAULT_EDITOR_SETTINGS, lineNumbers: false, fontSize: 14, fontFamily: "" });
  await size.fill("18");
  await size.press("Enter");
  await expect
    .poll(editor)
    .toEqual({ ...DEFAULT_EDITOR_SETTINGS, lineNumbers: false, fontSize: 18, fontFamily: "" });
  await font.fill("Menlo");
  await font.press("Tab");
  await expect
    .poll(editor)
    .toEqual({ ...DEFAULT_EDITOR_SETTINGS, lineNumbers: false, fontSize: 18, fontFamily: "Menlo" });
  expect(await patches()).toEqual([
    { editorLineNumbers: false },
    { editorFontSize: 18 },
    { editorFontFamily: "Menlo" },
  ]);

  // Out of range is brought into it before it is saved, and the field shows what was saved.
  await size.fill("30");
  await size.press("Enter");
  await expect(size).toHaveValue("24");
  await expect
    .poll(editor)
    .toEqual({ ...DEFAULT_EDITOR_SETTINGS, lineNumbers: false, fontSize: 24, fontFamily: "Menlo" });
  expect((await patches()).at(-1)).toEqual({ editorFontSize: 24 });
  // A field left empty is no size: it goes back to the saved one and nothing is sent.
  await size.fill("");
  await size.press("Enter");
  await expect(size).toHaveValue("24");
  expect(await patches()).toHaveLength(4);

  await page.keyboard.press("Escape");
  await menu(page, "settings");
  await expect(lineNumbers).not.toBeChecked();
  await expect(size).toHaveValue("24");
  await expect(font).toHaveValue("Menlo");
});

test("a font size with a fraction is saved as the whole number nearest it", async ({ page }) => {
  await start(page);
  const panel = await openSection(page, "모양");
  const size = panel.getByLabel("글꼴 크기");
  await size.fill("14.5");
  await size.press("Enter");
  await expect(size).toHaveValue("15");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.settings.editor.fontSize))
    .toBe(15);
});

test("a font size or font whose save failed is sent again as it is", async ({ page }) => {
  plainSettingsOnly();
  await start(page);
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const patchSettings = backend.patchSettings.bind(backend);
    const w = window as unknown as { patches: object[]; failures: number };
    w.patches = [];
    w.failures = 0;
    backend.patchSettings = (...args) => {
      w.patches.push(...args);
      return w.failures-- > 0
        ? Promise.reject(new Error("디스크가 가득 찼습니다"))
        : patchSettings(...args);
    };
  });
  const failOnce = () =>
    page.evaluate(() => ((window as unknown as { failures: number }).failures = 1));
  const patches = () => page.evaluate(() => (window as unknown as { patches: object[] }).patches);
  const editor = () => page.evaluate(() => window.__tote.backend.data.settings.editor);
  const panel = await openSection(page, "모양");
  const error = panel.locator(".modal-error");
  const size = panel.getByLabel("글꼴 크기");
  const font = panel.getByLabel("글꼴", { exact: true });
  await expect(size).toHaveValue("14");

  await failOnce();
  await size.fill("18");
  await size.press("Enter");
  await expect(error).toHaveText("오류: 디스크가 가득 찼습니다");
  // The same value again goes out once more and is saved.
  await size.press("Enter");
  await expect
    .poll(editor)
    .toEqual({ ...DEFAULT_EDITOR_SETTINGS, lineNumbers: true, fontSize: 18, fontFamily: "" });
  await expect(error).toHaveText("");

  await failOnce();
  await font.fill("Menlo");
  await font.press("Enter");
  await expect(error).toHaveText("오류: 디스크가 가득 찼습니다");
  await font.press("Enter");
  await expect
    .poll(editor)
    .toEqual({ ...DEFAULT_EDITOR_SETTINGS, lineNumbers: true, fontSize: 18, fontFamily: "Menlo" });
  expect(await patches()).toEqual([
    { editorFontSize: 18 },
    { editorFontSize: 18 },
    { editorFontFamily: "Menlo" },
    { editorFontFamily: "Menlo" },
  ]);
});

test("the root is saved with 적용 or Enter and only 닫기 is primary", async ({ page }) => {
  plainSettingsOnly();
  await start(page);
  await menu(page, "settings");
  const panel = settingsScreen(page);
  const root = panel.getByLabel("워크스페이스 루트");
  const saved = () => page.evaluate(() => window.__tote.backend.data.settings.workspaceRoot);
  await expect(root).toHaveAttribute("name", "workspaceRoot");
  await root.fill("~/적용");
  expect(await saved()).toBeNull();
  await panel.getByRole("button", { name: "적용", exact: true }).click();
  await expect.poll(saved).toBe("~/적용");
  await root.fill("~/엔터");
  await root.press("Enter");
  await expect.poll(saved).toBe("~/엔터");
  await expect(panel.getByRole("button", { name: "적용", exact: true })).not.toHaveClass(/primary/);
  await section(panel, "확장");
  await expect(panel.locator(".extension-row").first()).toBeVisible();
  // Every section's buttons, the hidden ones too.
  await expect(panel.locator("button.primary")).toHaveText(["닫기"]);
});

test("closing the settings, by Escape or 「닫기」, ends every config subscription it made", async ({
  page,
}) => {
  await start(page);
  // The controller's listeners for the open settings screen: its own and its shortcut section's.
  const listening = () =>
    page.evaluate(
      () =>
        (window.__tote.app as unknown as { configListeners: Set<unknown> }).configListeners.size,
    );
  for (const close of ["Escape", "닫기"]) {
    await menu(page, "settings");
    await expect(settingsScreen(page)).toBeVisible();
    expect(await listening(), close).toBeGreaterThan(0);
    if (close === "Escape") await page.keyboard.press("Escape");
    else await page.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(settingsScreen(page)).toHaveCount(0);
    await expect.poll(listening, { message: close }).toBe(0);
  }
});

test("the 모양 section holds the theme, editor and sidebar settings, each under its heading", async ({
  page,
}) => {
  plainSettingsOnly();
  await start(page);
  const panel = await openSection(page, "모양");
  const shown = panel.getByRole("tabpanel");
  await expect(shown.getByRole("heading", { level: 2 })).toHaveText(["테마", "편집기", "사이드바"]);
  // Each setting sits under its own heading, in this order.
  const tops = await Promise.all(
    [
      shown.getByRole("heading", { name: "테마" }),
      shown.getByRole("combobox", { name: "테마" }),
      shown.getByRole("heading", { name: "편집기" }),
      toggle(shown, "줄 번호 표시"),
      toggle(shown, "접기 버튼 표시"),
      toggle(shown, "줄 바꿈"),
      shown.getByRole("combobox", { name: "들여쓰기" }),
      shown.getByRole("spinbutton", { name: "글꼴 크기" }),
      shown.getByRole("textbox", { name: "글꼴" }),
      toggle(shown, "글자 수 표시"),
      shown.getByRole("heading", { name: "사이드바" }),
      toggle(shown, "메모 목록에 내용 표시"),
    ].map(async (control) => (await control.boundingBox())!.y),
  );
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  // One picker for the theme: no mode radios, no theme per appearance (user request 2026-11-02).
  await expect(shown.getByRole("radio")).toHaveCount(0);
  // The other picker is the editor's indent.
  await expect(shown.getByRole("combobox")).toHaveCount(2);
  const picker = shown.getByRole("combobox", { name: "테마" });
  // The modes, then the registry's themes under their own group (theme picker spec 「고르개」).
  await expect(picker.locator("option")).toHaveText(["자동", "라이트", "다크", "Light+", "Dark+"]);
  await expect(picker.locator("optgroup")).toHaveAttribute("label", "테마");
  await expect(picker.locator("optgroup option")).toHaveText(["Light+", "Dark+"]);
  await expect(picker).toHaveValue("auto");
});

test("the theme mode keeps the page light or dark whatever the OS, saved at once", async ({
  page,
}) => {
  await start(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const patchSettings = backend.patchSettings.bind(backend);
    (window as unknown as { patches: object[] }).patches = [];
    backend.patchSettings = (...args) => {
      (window as unknown as { patches: object[] }).patches.push(...args);
      return patchSettings(...args);
    };
  });
  const patches = () => page.evaluate(() => (window as unknown as { patches: object[] }).patches);
  const mode = () => page.evaluate(() => window.__tote.backend.data.settings.theme.mode);
  const drawnAs = () => page.evaluate(() => document.documentElement.dataset.appearance);
  const panel = await openSection(page, "모양");
  await expect.poll(drawnAs).toBe("light");

  const picker = panel.getByRole("combobox", { name: "테마" });
  await picker.selectOption({ label: "다크" });
  await expect.poll(mode).toBe("dark");
  await expect.poll(drawnAs).toBe("dark");
  expect(await patches()).toEqual([{ themeMode: "dark" }]);
  // The OS turning dark and back does not take the page with it.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(drawnAs).toBe("dark");

  await page.emulateMedia({ colorScheme: "dark" });
  await picker.selectOption({ label: "라이트" });
  await expect.poll(mode).toBe("light");
  await expect.poll(drawnAs).toBe("light");

  await picker.selectOption({ label: "자동" });
  await expect.poll(mode).toBe("auto");
  await expect.poll(drawnAs).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(drawnAs).toBe("light");
  expect(await patches()).toEqual([
    { themeMode: "dark" },
    { themeMode: "light" },
    { themeMode: "auto" },
  ]);
});

test("the theme mode reaches every window, and the screen shows a mode saved elsewhere", async ({
  context,
}) => {
  const first = await startWindows(context);
  const [second] = await Promise.all([nextWindow(first), menu(first, "new-window")]);
  for (const page of [first, second]) await page.emulateMedia({ colorScheme: "light" });
  const drawnAs = (page: Page) => page.evaluate(() => document.documentElement.dataset.appearance);
  await menu(second, "settings");
  await section(settingsScreen(second), "모양");
  const panel = await openSection(first, "모양");
  await panel.getByRole("combobox", { name: "테마" }).selectOption({ label: "다크" });
  for (const page of [first, second]) await expect.poll(() => drawnAs(page)).toBe("dark");
  await expect(second.getByRole("combobox", { name: "테마" })).toHaveValue("dark");
});

test("the settings dialog is a labelled modal and its sections are tabs", async ({ page }) => {
  plainSettingsOnly();
  await start(page);
  await menu(page, "settings");
  const panel = settingsScreen(page);
  await expect(panel).toHaveAttribute("aria-modal", "true");
  await expect(page.getByRole("dialog", { name: "설정" })).toBeVisible();
  const title = await panel.getAttribute("aria-labelledby");
  await expect(panel.locator(`#${title}`)).toHaveText("설정");
  await expect(panel.locator(".modal-error")).toHaveAttribute("aria-live", "polite");
  await expect(panel.getByRole("tablist")).toHaveAttribute("aria-orientation", "vertical");

  const tab = (name: string) => panel.getByRole("tab", { name, exact: true });
  const shows = async (name: string) => {
    await expect(tab(name)).toBeFocused();
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
    await expect(panel.locator("[role=tab][aria-selected=true]")).toHaveCount(1);
    const controls = await tab(name).getAttribute("aria-controls");
    const shown = panel.getByRole("tabpanel");
    await expect(shown).toHaveCount(1);
    await expect(shown).toHaveAttribute("id", controls!);
  };
  // The selected section's tab takes the focus as the screen opens.
  await shows("일반");
  const height = (await panel.boundingBox())!.height;
  await page.keyboard.press("ArrowDown");
  await shows("워크스페이스");
  await page.keyboard.press("ArrowDown");
  await shows("모양");
  await page.keyboard.press("ArrowDown");
  await shows("단축키");
  await page.keyboard.press("End");
  await shows("확장");
  await expect(panel.locator(".extension-row").first()).toBeVisible();
  expect((await panel.boundingBox())!.height).toBe(height);
  await page.keyboard.press("ArrowDown");
  await shows("일반");
  await page.keyboard.press("ArrowUp");
  await shows("확장");
  await page.keyboard.press("Home");
  await shows("일반");
});

/** Whether the editor's text is drawn in a font of one width: "iiii" as wide as "MMMM". */
const editorIsMonospace = (page: Page) =>
  page.locator(".cm-scroller").evaluate((scroller) => {
    const width = (text: string) => {
      const span = document.createElement("span");
      span.textContent = text;
      scroller.append(span);
      const measured = span.getBoundingClientRect().width;
      span.remove();
      return measured;
    };
    return Math.abs(width("iiiiiiiiii") - width("MMMMMMMMMM")) < 0.5;
  });

test("a font that is not there falls back to the default monospace, not to serif", async ({
  page,
}) => {
  await start(page, { memos: lineMemos });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await expect(page.locator(".cm-content")).toBeFocused();
  expect(await editorIsMonospace(page)).toBe(true);
  await patch(page, { editorFontFamily: "NoSuchFont Zz" });
  await expect
    .poll(() => page.locator(".cm-scroller").evaluate((el) => getComputedStyle(el).fontFamily))
    .toContain("NoSuchFont Zz");
  expect(await editorIsMonospace(page)).toBe(true);
  // A name CSS cannot read as it is is quoted, and still falls back.
  await patch(page, { editorFontFamily: "3270 Nope" });
  await expect
    .poll(() => page.locator(".cm-scroller").evaluate((el) => getComputedStyle(el).fontFamily))
    .toContain("3270 Nope");
  expect(await editorIsMonospace(page)).toBe(true);
  // A newline in a hand-edited name: unescaped it would end the CSS string and throw the editor
  // theme's rule away, the font size with it.
  await patch(page, { editorFontSize: 18, editorFontFamily: "3270\nNope" });
  await expect
    .poll(() => page.locator(".cm-scroller").evaluate((el) => getComputedStyle(el).fontSize))
    .toBe("18px");
  expect(await editorIsMonospace(page)).toBe(true);
});

/** Each line number's box against its line's: [gutter top, line top, gutter height, line height]. */
const numberedLines = (page: Page) =>
  page.locator(".cm-editor").evaluate((editor) => {
    // Without the spacer CodeMirror sizes the gutter with, which is hidden and has no height.
    const numbers = [
      ...editor.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement"),
    ].filter((el) => el.style.visibility !== "hidden");
    const lines = [...editor.querySelectorAll(".cm-line")];
    return lines.map((line, at) => {
      const a = numbers[at].getBoundingClientRect();
      const b = line.getBoundingClientRect();
      return [Math.round(a.top), Math.round(b.top), Math.round(a.height), Math.round(b.height)];
    });
  });

test("a new font size remeasures the open editors, so the line numbers stay with their lines", async ({
  page,
}) => {
  await start(page, {
    // Plain text: Markdown's colours come in a moment later, and their redraw measures the editor
    // anyway, which would hide a measure the font change did not ask for.
    memos: { a: fakeMemo("가.txt", "하나\n둘\n셋\n넷\n다섯\n여섯", { modifiedMs: 4 }) },
  });
  await page.locator(".memo-row", { hasText: "가" }).click();
  await expect(page.locator(".cm-line")).toHaveCount(6);
  const aligned = (boxes: number[][]) =>
    boxes.every(([gutterTop, lineTop, gutterHeight, lineHeight]) => {
      return Math.abs(gutterTop - lineTop) <= 1 && Math.abs(gutterHeight - lineHeight) <= 1;
    });
  expect(aligned(await numberedLines(page))).toBe(true);
  const before = await numberedLines(page);
  await patch(page, { editorFontSize: 24 });
  await expect
    .poll(() => page.locator(".cm-scroller").evaluate((el) => getComputedStyle(el).fontSize))
    .toBe("24px");
  // The lines grew; the numbers follow at the next measure, without a click or a resize. Not
  // polled: some later update of the editor measures it anyway, and would hide a missing one.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const after = await numberedLines(page);
  expect(after[5][1]).toBeGreaterThan(before[5][1]);
  expect(aligned(after), JSON.stringify(after)).toBe(true);
});

test("the general section sets the trash retention", async ({ page }) => {
  plainSettingsOnly();
  await start(page);
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const patchSettings = backend.patchSettings.bind(backend);
    (window as unknown as { patches: object[] }).patches = [];
    backend.patchSettings = (...args) => {
      (window as unknown as { patches: object[] }).patches.push(...args);
      return patchSettings(...args);
    };
  });
  const patches = () => page.evaluate(() => (window as unknown as { patches: object[] }).patches);
  const trash = () => page.evaluate(() => window.__tote.backend.data.settings.trash);
  const panel = await openSection(page, "일반");
  // On is emptying (사용자 결정(2026-11-18): UI 점검 시안), the days under it — and no line of
  // help, the sections holding no notes (user request 2026-11-02).
  const auto = panel.getByRole("checkbox", { name: "휴지통 자동 비우기", exact: true });
  const days = panel.getByRole("spinbutton", { name: "일이 지난 메모를 영구 삭제" });
  const daysRow = panel.locator(".trash-days");
  await expect(auto).toBeChecked();
  await expect(days).toHaveValue("60");
  await expect(days).toBeEnabled();
  await expect(days).toHaveAttribute("min", "1");
  await expect(days).toHaveAttribute("max", "3650");
  await expect(panel.locator(".trash-days-unit")).toHaveText("일이 지난 메모를 영구 삭제");
  await expect(daysRow).not.toHaveClass(/\boff\b/);
  // The switch on the label's line, the days below it in the controls' column; the checkbox's own
  // margin sets it a little in from the column's edge.
  const [switchBox, rowBox] = await Promise.all([auto.boundingBox(), daysRow.boundingBox()]);
  expect(rowBox!.y).toBeGreaterThan(switchBox!.y + switchBox!.height);
  expect(Math.abs(switchBox!.x - rowBox!.x)).toBeLessThan(4);

  await days.fill("30");
  await days.press("Enter");
  await expect.poll(trash).toEqual({ retentionDays: 30 });
  expect(await patches()).toEqual([{ trashRetentionDays: 30 }]);

  // No number of days: back to the saved one, and nothing is sent.
  for (const typed of ["0", "", "-3"]) {
    await days.fill(typed);
    await days.press("Enter");
    await expect(days).toHaveValue("30");
  }
  await days.fill("");
  await days.pressSequentially("abc");
  await days.press("Tab");
  await expect(days).toHaveValue("30");
  expect(await patches()).toHaveLength(1);

  // Past the end is brought into the range, and the field shows what was saved.
  await days.fill("5000");
  await days.press("Enter");
  await expect(days).toHaveValue("3650");
  await expect.poll(trash).toEqual({ retentionDays: 3650 });
  expect((await patches()).at(-1)).toEqual({ trashRetentionDays: 3650 });

  await auto.uncheck();
  await expect.poll(trash).toEqual({ retentionDays: null });
  expect((await patches()).at(-1)).toEqual({ trashRetentionDays: null });
  await expect(days).toBeDisabled();
  await expect(days).toHaveValue("3650");
  await expect(daysRow).toHaveClass(/\boff\b/);
  // The words dimmed with the field.
  expect(
    await panel.locator(".trash-days-unit").evaluate((el) => {
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.color = "var(--muted)";
      const muted = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(el).color === muted;
    }),
  ).toBe(true);

  await page.keyboard.press("Escape");
  await openSection(page, "일반");
  await expect(auto).not.toBeChecked();
  await expect(days).toBeDisabled();
  await expect(daysRow).toHaveClass(/\boff\b/);
  await auto.check();
  await expect(days).toBeEnabled();
  await expect(daysRow).not.toHaveClass(/\boff\b/);
  await expect.poll(trash).toEqual({ retentionDays: 60 });
  expect((await patches()).at(-1)).toEqual({ trashRetentionDays: 60 });
  expect(await patches()).toHaveLength(4);
});

test("a font size under the smallest is brought up to it, 0 included", async ({ page }) => {
  await start(page);
  const panel = await openSection(page, "모양");
  const size = panel.getByLabel("글꼴 크기");
  for (const typed of ["5", "0"]) {
    await size.fill("14");
    await size.press("Enter");
    await size.fill(typed);
    await size.press("Enter");
    await expect(size).toHaveValue("11");
    await expect
      .poll(() => page.evaluate(() => window.__tote.backend.data.settings.editor.fontSize))
      .toBe(11);
  }
});

// The dialogs' text fields fill the row (`.modal input`); a box or a radio stretched with them
// squeezes the words beside it.
for (const width of [1440, 760]) {
  test(`an extension's row and the precedence keep their words on one line (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await start(page, {
      userExtensions: [
        {
          id: "someone.night",
          version: "1.0.0",
          displayName: "Night Theme",
          source: "user",
          enabled: true,
          path: "/x",
        },
      ],
    });
    const panel = await openSection(page, "확장");
    const lines = (el: HTMLElement | SVGElement) => {
      // The text's own boxes: one around it (a button's `span`) is no line of its own.
      const range = document.createRange();
      range.selectNodeContents(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    };
    expect(await panel.getByRole("button", { name: "제거" }).evaluate(lines)).toBe(1);
    expect(await panel.getByText("Night Theme", { exact: true }).evaluate(lines)).toBe(1);
    for (const box of [
      panel.getByRole("checkbox").or(panel.getByRole("switch")),
      ...(await panel.getByRole("radio").all()),
    ]) {
      expect((await box.boundingBox())!.width).toBeLessThan(24);
    }
  });
}
