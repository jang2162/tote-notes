import { expect, test, type Page } from "@playwright/test";
import { saveWebCapture } from "capturebound/web";

import { fakeFile, fakeMemo, type FakeData, type FakeTrashed } from "../../src/backend/fake";
import { menu, paneSession, settingsScreen, start } from "../e2e/helpers";

// The screens as pictures in temp/captures/, for `capturebound push` (docs/guides/captures.md). The
// path in that folder is the screen's key there. The memos are made up and stay so: a picture sent
// cannot be deleted.

const OUT = "temp/captures";
/** By profile (capturebound.yaml): a new window's size, and the least a window is narrowed to. */
const PROFILES = {
  "window-1100": { width: 1100, height: 760 },
  "window-480": { width: 480, height: 640 },
};
const NOW = Date.parse("2026-03-10T01:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** `preview`: what the app makes of a Markdown memo (src-tauri/src/workspace/preview.rs). The fake's own keeps the
 * marks the app takes off. */
const memo = (file: string, text: string, ago: number, preview?: string) => ({
  ...fakeMemo(file, text, { modifiedMs: NOW - ago }),
  ...(preview === undefined ? {} : { preview }),
});
const gone = (file: string, text: string, days: number): FakeTrashed => ({
  ...memo(file, text, (days + 2) * DAY),
  deletedMs: NOW - days * DAY,
});

const MEMOS: FakeData["memos"] = {
  picnic: {
    ...memo(
      "봄 소풍.md",
      `# 봄 소풍

토요일 아침 10시에 **공원 정문**에서 만난다. 비가 오면 도서관으로 바꾼다.

## 할 일

- [x] 돗자리 빌리기
- [ ] 도시락 나누기
- [ ] 사진 담당 정하기

## 가져올 것

| 물건   | 맡은 사람 |
| ------ | --------- |
| 돗자리 | 하늘      |
| 보온병 | 바다      |

> 정류장에서 내려 강을 따라 5분 걸으면 된다.
`,
      HOUR,
      "토요일 아침 10시에 공원 정문에서 만난다. 비가 오면 도서관으로 바꾼다.",
    ),
    pinned: true,
  },
  shopping: memo(
    "장보기.md",
    "# 장보기\n\n- 우유\n- 달걀\n- 소풍 도시락 재료\n",
    3 * HOUR,
    "우유 달걀 소풍 도시락 재료",
  ),
  script: memo(
    "목록 읽기.ts",
    `import { readFile } from "node:fs/promises";

interface Item {
  title: string;
  done: boolean;
}

/** 아직 남은 일만 돌려준다. */
export async function remaining(path: string): Promise<Item[]> {
  const items: Item[] = JSON.parse(await readFile(path, "utf8"));
  return items.filter((item) => !item.done);
}
`,
    DAY,
  ),
  books: memo("독서 모임.md", "# 독서 모임\n\n이번 달 책은 아직 정하지 않았다.\n", 2 * DAY),
  config: memo("설정 예시.json", '{\n  "name": "예시",\n  "size": 14\n}\n', 4 * DAY),
};

const TRASH: FakeData["trash"] = {
  old: gone("지난 소풍.md", "# 지난 소풍\n\n작년에는 호수 쪽으로 갔다.\n", 1),
  sum: gone("임시 계산.txt", "12 + 30 = 42\n", 9),
};

const workspace = (name: string, open = false) => ({
  name,
  path: `/fake/${name}`,
  open,
  windows: open ? 1 : 0,
  missing: false,
});

const tab = (memoId: string) => ({ kind: "memo", memoId });

const SEED: Partial<FakeData> = {
  version: "9.0.0",
  memos: MEMOS,
  trash: TRASH,
  macTitlebar: true,
  clock: NOW,
  workspaces: [workspace("메모", true), workspace("모임"), workspace("살림")],
  session: paneSession([[tab("picnic"), tab("shopping"), tab("script")]]),
};

const dialog = (page: Page) => page.getByRole("dialog").or(page.getByRole("alertdialog"));

/** The dialog is there to see: `toBeVisible` takes a transparent one for visible too. */
async function shown(page: Page): Promise<void> {
  await expect
    .poll(() =>
      dialog(page).evaluate(
        (el) =>
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          el.getAnimations({ subtree: true }).length === 0,
      ),
    )
    .toBe(true);
}

/** Every editor on show has its colours: they come from a worker, any time after the text. */
async function coloured(page: Page): Promise<void> {
  for (const editor of await page.locator(".cm-content").filter({ visible: true }).all())
    await expect(editor.locator("span[class*='tm-c']").first()).toBeVisible();
}

const settings = (tabName: string) => async (page: Page) => {
  await menu(page, "settings");
  await settingsScreen(page).getByRole("tab", { name: tabName, exact: true }).click();
  await shown(page);
};

async function quickOpen(page: Page, text: string): Promise<void> {
  await menu(page, "quick-open");
  await dialog(page).locator("input").fill(text);
  await expect(dialog(page).getByRole("menuitem").first()).toBeVisible();
  await shown(page);
}

async function openTrash(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: /^휴지통/ })
    .first()
    .click();
  await expect(page.locator(".trash-row").first()).toBeVisible();
}

/** Another app writes the memo on show while it has text not saved yet. */
async function conflict(page: Page): Promise<void> {
  await page.evaluate((data) => {
    const { app, backend } = window.__tote;
    app.view.dispatch({ changes: { from: 0, insert: "내가 쓴 줄\n" }, userEvent: "input.type" });
    Object.assign(backend.data.memos.picnic, { data });
    backend.outside({ kind: "workspace", changes: [{ kind: "modified", id: "picnic" }] });
  }, fakeFile("# 봄 소풍\n\n다른 앱에서 쓴 줄\n"));
  await expect(page.locator(".banner")).toBeVisible();
}

const openSidebar = (page: Page) => page.getByRole("button", { name: "사이드바 펼치기" }).click();

interface Shot {
  seed?: Partial<FakeData>;
  dark?: boolean;
  profile?: keyof typeof PROFILES;
  open?(page: Page): Promise<unknown>;
}

/** By key. **A key sent once is not changed**: another key is another screen, and the feedback stays
 * with the old one. The names shown are capturebound.yaml's. */
const SHOTS: Record<string, Shot> = {
  main: {},
  "main@dark": { dark: true },
  "main@split": {
    seed: { session: paneSession([[tab("script"), tab("picnic")], [tab("shopping")]]) },
  },
  "main@first": { seed: { memos: {}, trash: {}, session: null } },
  "main@no-tab": { seed: { session: null } },
  preview: {
    open: async (page) => {
      await menu(page, "toggle-preview");
      await expect(page.frameLocator("iframe.viewer-frame").locator("h1")).toHaveText("봄 소풍");
    },
  },
  "quick-open": { open: (page) => quickOpen(page, "소풍") },
  "quick-open@commands": { open: (page) => quickOpen(page, ">탭") },
  search: {
    open: async (page) => {
      await menu(page, "search-workspace");
      await page.getByPlaceholder("워크스페이스 검색").fill("소풍");
      await expect(page.locator(".search-status")).toHaveText("2개 파일에서 2개");
    },
  },
  find: {
    open: async (page) => {
      await page.locator(".cm-content").click();
      await page.keyboard.press("Meta+f");
      await page.keyboard.type("소풍");
      await expect(page.locator(".cm-searchMatch").first()).toBeVisible();
    },
  },
  switcher: {
    open: async (page) => {
      await page.locator(".ws-switcher-button").click();
      await expect(page.getByRole("menuitemradio", { checked: true })).toBeFocused();
    },
  },
  trash: {
    open: async (page) => {
      await openTrash(page);
      await page.locator(".trash-row").first().click();
      await expect(page.locator(".cm-content")).toContainText("호수 쪽으로");
    },
  },
  "trash@undo": {
    seed: { popupMenuPick: "trash" },
    open: async (page) => {
      await page.locator(".memo-row", { hasText: "장보기" }).click({ button: "right" });
      await expect(page.getByRole("button", { name: "되돌리기" })).toBeVisible();
    },
  },
  "trash@empty": {
    seed: { trash: {} },
    open: (page) =>
      page
        .getByRole("button", { name: /^휴지통/ })
        .first()
        .click(),
  },
  "trash@confirm": {
    open: async (page) => {
      await openTrash(page);
      await page.getByRole("button", { name: "휴지통 비우기" }).first().click();
      await shown(page);
    },
  },
  versions: {
    seed: {
      backups: {
        picnic: [
          { snapshot: "20260309-180000", file: "봄 소풍.md", text: "# 봄 소풍\n\n날짜 정하기\n" },
          { snapshot: "20260310-090000", file: "봄 소풍.md", text: "# 봄 소풍\n\n토요일 아침\n" },
        ],
      },
    },
    open: async (page) => {
      await menu(page, "versions");
      await expect(dialog(page)).toContainText("토요일 아침");
      await shown(page);
    },
  },
  conflict: { open: conflict },
  compare: {
    open: async (page) => {
      await conflict(page);
      await page.getByRole("button", { name: "비교…" }).click();
      await expect(dialog(page)).toContainText("다른 앱에서 쓴 줄");
      await shown(page);
    },
  },
  narrow: { profile: "window-480" },
  "narrow@sidebar": { profile: "window-480", open: openSidebar },
  update: {
    open: async (page) => {
      await page.evaluate(() =>
        window.__tote.backend.offerUpdate({
          version: "9.1.0",
          current: "9.0.0",
          notes: "검색이 빨라졌습니다.",
        }),
      );
      await shown(page);
    },
  },
  "settings/general": { open: settings("일반") },
  "settings/general@dark": { dark: true, open: settings("일반") },
  "settings/workspaces": { open: settings("워크스페이스") },
  "settings/appearance": { open: settings("모양") },
  "settings/shortcuts": { open: settings("단축키") },
  "settings/extensions": { open: settings("확장") },
};

test.describe.configure({ mode: "parallel" });

for (const [key, shot] of Object.entries(SHOTS)) {
  test(key, async ({ page }) => {
    // Not `page.clock`: it takes over requestAnimationFrame too, and a dialog (React Aria's modal)
    // can stay transparent in the picture while every check here passes.
    await page.addInitScript((now) => {
      const Real = Date;
      globalThis.Date = class extends Real {
        constructor(...args: [] | [number]) {
          super(...((args.length > 0 ? args : [now]) as [number]));
        }
        static override now = () => now;
      } as DateConstructor;
    }, NOW);
    const profile = shot.profile ?? "window-1100";
    const size = PROFILES[profile];
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: shot.dark ? "dark" : "light", reducedMotion: "reduce" });
    await start(page, { ...SEED, ...shot.seed });
    await coloured(page);
    await shot.open?.(page);
    await coloured(page);
    // Off every button and row, so nothing is drawn as pointed at.
    await page.mouse.move(size.width - 1, size.height - 1);
    await page.evaluate(() => document.fonts.ready);
    // Alike three times over is at rest.
    let last: Buffer | null = null;
    let alike = 0;
    await expect
      .poll(
        async () => {
          const next = await page.screenshot({ animations: "disabled", caret: "hide" });
          alike = last?.equals(next) ? alike + 1 : 0;
          last = next;
          return alike;
        },
        { intervals: [250], timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(2);
    const path = `${OUT}/${key}~${profile}.png`;
    await page.screenshot({ path, animations: "disabled", caret: "hide" });
    await saveWebCapture(page, path);
  });
}
