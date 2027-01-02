import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import {
  defaultFakeData,
  FAKE_STORAGE_KEY,
  fakeFile,
  fakeMemo,
  type FakeData,
} from "../../src/backend/fake";
import { LOST_SAVE } from "../../src/backend/fake-hub";
import type { OutsideChange } from "../../src/backend/types";
import {
  isSessionPane,
  parseSessionFile,
  sessionPanes,
  type PaneSession,
  type SessionNode,
} from "../../src/core/session";
import { REACT_PARTS, type ReactPart } from "../../src/ui/react-parts";

/** Opens the app on the fake backend seeded with `patch`. The seed is written once per test, so
 * reloading keeps the fake's data — that is how these specs simulate a restart. */
export async function start(page: Page, patch: Partial<FakeData> = {}): Promise<void> {
  const seed = JSON.stringify({ ...defaultFakeData(), ...patch });
  await page.addInitScript(
    ([key, json]) => {
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, json);
    },
    [FAKE_STORAGE_KEY, seed] as const,
  );
  await page.goto("/");
  await ready(page);
}

/** Opens the app as windows of one workspace on the fake backend seeded with `patch` (`FakeHub`),
 * and returns the first window. The seed is written once per context, so a window opened later
 * — or after the others closed, as at a restart — shares the data. */
export async function startWindows(
  context: BrowserContext,
  patch: Partial<FakeData> = {},
): Promise<Page> {
  const seed = JSON.stringify({ ...defaultFakeData(), ...patch });
  await context.addInitScript(
    ([key, json]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, json);
    },
    [FAKE_STORAGE_KEY, seed] as const,
  );
  // A window told of a change it never saw has missed it: the test fails over that by name, not
  // over whatever the window did not show.
  context.on("weberror", (error) => {
    const { message } = error.error();
    if (message.includes(LOST_SAVE)) expect.soft(message).toBe("");
  });
  return openWindow(context, "ws-1");
}

/** Opens window `label` as the app reopens one at launch. */
export async function openWindow(context: BrowserContext, label: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`/?window=${label}`);
  await ready(page);
  return page;
}

/** The window `page` opens next — a torn-off tab's, ⌥⌘N's — once it is ready. */
export async function nextWindow(page: Page): Promise<Page> {
  const popup = await page.waitForEvent("popup");
  await ready(popup);
  return popup;
}

export async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__tote?.ready === true);
}

/** What the pop-up menus of `page` pick from now on. Kept in the page, not in the fake's data: the
 * windows of one context share that through `localStorage`, and another window's save, of a copy
 * read before the pick, takes the pick out again. */
export function pickMenu(page: Page, id: string | null): Promise<void> {
  return page.evaluate((id) => {
    const { backend } = window.__tote;
    const show = Object.getPrototypeOf(backend).showPopupMenu as typeof backend.showPopupMenu;
    backend.showPopupMenu = async (...args) => {
      await show.apply(backend, args);
      return id;
    };
  }, id);
}

/** Opens memo 장보기 (우유) on the fake backend seeded with `seed`. */
export async function openShopping(page: Page, seed: Partial<FakeData> = {}): Promise<void> {
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유") }, ...seed });
  await page.locator(".memo-row", { hasText: "장보기" }).click();
  await expect(page.locator(".cm-content")).toHaveText("우유");
}

/** Opens 장보기 (우유), types 「 계란」 behind 우유, and another app writes 두유 and is heard — in one
 * go, so the order is the test's and not the load's: typed, written elsewhere, heard, and only
 * then the save's timer. With `heard: false` the watcher stays silent — the write is inside the
 * save's half second and the save is the first to meet it. */
export async function typeWhileChangedElsewhere(
  page: Page,
  options: { heard?: boolean } = {},
): Promise<void> {
  await openShopping(page);
  const change: OutsideChange = { kind: "workspace", changes: [{ kind: "modified", id: "a" }] };
  await page.evaluate(
    ([data, heard]) => {
      const { app, backend } = window.__tote;
      app.view.dispatch({
        changes: { from: 2, insert: " 계란" },
        selection: { anchor: 5 },
        userEvent: "input.type",
      });
      Object.assign(backend.data.memos.a, { data, modifiedMs: 900 });
      if (heard) backend.outside(heard);
    },
    [fakeFile("두유"), options.heard === false ? null : change] as const,
  );
}

/** Every write the window has scheduled — memo saves, its session — has run (`WriteScheduler`):
 * a save a key or an edit scheduled has gone out by now, so what `memoWrites` says is final. */
export async function writesSettled(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__tote.app.writes.pending())).toBe(0);
}

/** How many saves of memo `id` the fake has written. */
export function memoWrites(page: Page, id: string): Promise<number> {
  return page.evaluate((memo) => window.__tote.backend.data.memoWrites[memo] ?? 0, id);
}

/** A version 2 session of one window whose panes hold `tabs` side by side, each pane's first tab
 * active. `focusedPane` is focused (the first by default); `widths` are the panes' shares (equal
 * by default). */
export function paneSession(
  tabs: object[][],
  options: { focusedPane?: number; widths?: number[] } = {},
): string {
  const widths = options.widths ?? tabs.map(() => 1 / tabs.length);
  return JSON.stringify({
    version: 2,
    windows: [
      {
        panes: tabs.map((each, index) => ({
          tabs: each,
          activeTab: each.length ? 0 : -1,
          width: widths[index],
        })),
        focusedPane: options.focusedPane ?? 0,
      },
    ],
  });
}

/** A version 2 session of one window with the layout tree `layout` (`{ axis, shares, children }`
 * branches over `{ tabs, activeTab }` panes) and `focusedPane` focused, counted depth first. */
export function layoutSession(layout: object, focusedPane = 0): string {
  return JSON.stringify({ version: 2, windows: [{ layout, focusedPane }] });
}

async function sessionLayout(page: Page, window: number): Promise<SessionNode | undefined> {
  // `self`: the browser's window, which the `window` parameter hides here.
  const text = await page.evaluate(() => self.__tote.backend.data.session);
  return parseSessionFile(text).windows[window]?.layout;
}

/** Pane `pane` (depth first) of window `window` in the fake's session file, as the app reads it
 * back; an empty pane while the file has none, so a poll waits for it. */
export async function sessionPane(page: Page, window = 0, pane = 0): Promise<PaneSession> {
  const layout = await sessionLayout(page, window);
  return (layout && sessionPanes(layout)[pane]) ?? { tabs: [], activeTab: -1 };
}

/** How many panes window `window` has in the fake's session file; 0 while the file has none. */
export async function sessionPaneCount(page: Page, window = 0): Promise<number> {
  const layout = await sessionLayout(page, window);
  return layout ? sessionPanes(layout).length : 0;
}

/** The share of the editing area's width that pane `pane` has in a row of panes; 1 for a lone
 * pane, NaN while the file has no such pane. */
export async function sessionWidth(page: Page, window = 0, pane = 0): Promise<number> {
  const layout = await sessionLayout(page, window);
  if (!layout || isSessionPane(layout)) return layout ? 1 : Number.NaN;
  return layout.shares[pane] ?? Number.NaN;
}

/** Holds the fake at `gate` — set on it now, taken by its next switch or tear-off — until the
 * returned function is called: the test acts while the backend is busy, without a timer. */
export async function hold(
  page: Page,
  gate: "switchGate" | "tearOffGate",
): Promise<() => Promise<void>> {
  await page.evaluate((name) => {
    window.__tote.backend[name] = new Promise<void>((resolve) =>
      Object.assign(window, { [`release-${name}`]: resolve }),
    );
  }, gate);
  return () =>
    page.evaluate(
      (name) => (window as unknown as Record<string, () => void>)[`release-${name}`](),
      gate,
    );
}

/** The window's panes from the top down, left to right on one level. A split leaves the panes'
 * elements where they are, so their order in the DOM is not the layout's. Read once: a pane opened
 * or closed after the call shifts what these point at. */
export async function panesByPosition(page: Page): Promise<Locator[]> {
  const all = page.locator(".pane");
  const places = await all.evaluateAll((els) =>
    els.map((el) => {
      const { top, left } = el.getBoundingClientRect();
      return { top: Math.round(top), left: Math.round(left) };
    }),
  );
  return places
    .map((place, index) => ({ ...place, index }))
    .sort((a, b) => a.top - b.top || a.left - b.left)
    .map(({ index }) => all.nth(index));
}

/** `locator`'s box. `boundingBox` does not wait, and right after a restore the tab bar is drawn
 * again: a box read while its tabs are being replaced is null, so it is read until there is one. */
export async function boxOf(
  locator: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  let box: Awaited<ReturnType<Locator["boundingBox"]>> = null;
  await expect.poll(async () => (box = await locator.boundingBox())).not.toBeNull();
  return box!;
}

/** The middle of `locator`'s box. */
export async function centre(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await boxOf(locator);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Past the window's left edge, in client coordinates. WebKit goes on sending the pointer's moves
 * and its release there, as the app's webview is to (Task 1 of the free splits plan). */
export const OUTSIDE = { x: -80, y: 300 };

/** Presses on `tab`'s middle and moves out of the window (`OUTSIDE`) in steps; lets go there
 * unless `release` is false. Returns the screen point of the last move: where a drop there is
 * let go of, as the page hands it to `tearOffTab`. */
export async function dragOut(
  page: Page,
  tab: Locator,
  release = true,
): Promise<{ x: number; y: number }> {
  let box: Awaited<ReturnType<Locator["boundingBox"]>> = null;
  // `boundingBox` does not wait: right after a restore the tab bar may be drawn again.
  while (!(box = await tab.boundingBox())) await page.waitForTimeout(20);
  await page.evaluate(() =>
    window.addEventListener("pointermove", (event) => {
      window.lastScreenPoint = { x: event.screenX, y: event.screenY };
    }),
  );
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(OUTSIDE.x, OUTSIDE.y, { steps: 8 });
  const at = await page.evaluate(() => window.lastScreenPoint!);
  if (release) await page.mouse.up();
  return at;
}

/** Presses the grip on the sidebar's right edge — at its middle, or at height `y` — and moves to
 * `x` in steps; lets go there unless `release` is false. The press is on the edge itself, so the
 * sidebar is `x` wide where the pointer stops. */
export async function dragSidebarTo(
  page: Page,
  x: number,
  options: { y?: number; release?: boolean } = {},
): Promise<void> {
  const grip = await boxOf(page.locator(".sidebar-divider"));
  const from = { x: grip.x + grip.width / 2, y: options.y ?? grip.y + grip.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(x, from.y, { steps: 4 });
  if (options.release !== false) await page.mouse.up();
}

/** The sidebar's width as drawn. */
export function sidebarWidth(page: Page): Promise<number> {
  return page.locator(".sidebar").evaluate((el) => el.getBoundingClientRect().width);
}

/** What the native menu would send. */
export function menu(page: Page, id: string): Promise<void> {
  return page.evaluate((menuId) => window.__tote.backend.menu(menuId), id);
}

/** The app logs each error it reports; the ones a test makes on purpose stay out of the output.
 * Vite's client wraps `console.error` to forward it to the dev server's log (`forwardConsole`, on
 * when Vite sees an agent run it), so the filter stays outermost: whatever is assigned later goes
 * under it. That wrapper calls the `console.error` it read — the filter — so a call that comes back
 * into the filter goes straight to the browser's own. A page keeps one filter: a later call adds
 * its words to it. */
export async function quietErrors(
  page: Page | BrowserContext,
  ...expected: string[]
): Promise<void> {
  await page.addInitScript((expected) => {
    if (window.__quietErrors) {
      window.__quietErrors.push(...expected);
      return;
    }
    const words = (window.__quietErrors = [...expected]);
    const own = console.error.bind(console);
    let inner = own;
    let inside = false;
    const filtered = (...args: unknown[]) => {
      if (args.some((arg) => words.some((text) => String(arg).includes(text)))) return;
      if (inside) return own(...args);
      inside = true;
      try {
        inner(...args);
      } finally {
        inside = false;
      }
    };
    Object.defineProperty(console, "error", {
      configurable: true,
      get: () => filtered,
      set: (next: typeof console.error) => {
        inner = next;
      },
    });
  }, expected);
}

/** Holds the answers of memo saves (`writeMemo`) — the file is written at once, as the native side
 * writes it when asked — until the returned function is called: the test acts between a save and
 * the window hearing of it. The returned function comes back a task later, when what the answers
 * set off (the memo list and the tab bars drawn again) has run. */
export async function holdSaveAnswers(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const write = backend.writeMemo.bind(backend);
    const held = new Promise<void>((resolve) =>
      Object.assign(window, { releaseSaveAnswers: resolve }),
    );
    backend.writeMemo = async (...args) => {
      const info = await write(...args);
      await held;
      return info;
    };
  });
  return () =>
    page.evaluate(() => {
      (window as unknown as { releaseSaveAnswers(): void }).releaseSaveAnswers();
      return new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
}

/** The settings screen, the plain one or React's (`TOTE_REACT_PARTS`). */
export const settingsScreen = (page: Page): Locator =>
  page.getByRole("dialog", { name: "설정", exact: true });

/** The on/off setting `name`: a checkbox on the plain screen, a switch on React's. */
export const toggle = (panel: Locator, name: string): Locator =>
  panel
    .getByRole("checkbox", { name, exact: true })
    .or(panel.getByRole("switch", { name, exact: true }));

/** Turns it over with the keys: the switch's own box is not drawn, so the mouse cannot press it. */
export async function flip(panel: Locator, name: string): Promise<void> {
  await toggle(panel, name).focus();
  await panel.page().keyboard.press("Space");
}

/** Whether this run draws `part` with React (`TOTE_REACT_PARTS`), for what looks different there. */
export const drawnWithReact = (part: ReactPart): boolean =>
  (process.env.TOTE_REACT_PARTS?.split(",") ?? REACT_PARTS).includes(part);

/** What `button` says of itself when pointed at: its title, or the tooltip of React's. */
export async function expectHint(button: Locator, text: string): Promise<void> {
  if (!drawnWithReact("sidebar")) return expect(button).toHaveAttribute("title", text);
  const page = button.page();
  await page.mouse.move(0, 0);
  await button.hover();
  await expect(page.getByRole("tooltip")).toHaveText(text);
  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
}

/** For a test of the plain `part`'s own markup or look: left out of a run that draws it with React.
 * What it does is held to the same in tests/e2e/react, which runs always. */
export function plainOnly(part: ReactPart): void {
  test.skip(drawnWithReact(part), "of the plain screen's own markup");
}

export const plainSettingsOnly = (): void => plainOnly("settings");

// Where the parts are, on the plain screen or on React's as this run draws them.
const tabsOn = drawnWithReact("tabs");
export const TAB = tabsOn ? "[data-doc-tab]" : ".tab";
/** The name in a tab. */
export const TITLE = tabsOn ? "[data-doc-tab-name]" : ".tab-title";
export const TAB_TITLE = `${TAB} ${TITLE}`;
export const ACTIVE_TAB = tabsOn ? "[data-doc-tab][data-selected]" : ".tab.active";
export const ACTIVE_TITLE = `${ACTIVE_TAB} ${TITLE}`;
export const OTHER_TAB = tabsOn ? "[data-doc-tab]:not([data-selected])" : ".tab:not(.active)";
export const TRASHED_TAB = tabsOn ? "[data-doc-tab]:has(:text-is('휴지통'))" : ".tab.trashed";
export const TAB_CLOSE = tabsOn ? "button[aria-label$='탭 닫기']" : ".tab-close";
export const TAB_BAR = tabsOn ? ".tn-tabbar" : ".tabbar";

const dialogsOn = drawnWithReact("dialogs");
const DIALOG = ":is([role=dialog], [role=alertdialog])";
/** Any dialog up: each kind is drawn by a part of its own. */
export const MODAL =
  dialogsOn || drawnWithReact("quick") || drawnWithReact("settings")
    ? `:is(.modal, ${DIALOG})`
    : ".modal";
export const MODAL_INPUT = `${MODAL} input`;
export const CONFIRM = dialogsOn ? DIALOG : ".modal.confirm";
export const CONFIRM_BUTTON = `${CONFIRM} button`;
export const UPDATE = dialogsOn ? DIALOG : ".modal.update";
export const PICKER = dialogsOn ? DIALOG : ".modal.picker";
export const PICKER_INPUT = `${PICKER} input`;
export const PICKER_ITEM = dialogsOn ? `${DIALOG} [role=menuitem]` : ".modal.picker li";

/** What a question says: its sentence, then the warning under it if there is one. */
export async function expectAsked(dialog: Locator, says: string[]): Promise<void> {
  if (!dialogsOn) return expect(dialog.locator("p")).toHaveText(says);
  await expect(dialog.getByRole("heading")).toHaveText(says[0]);
  for (const each of says.slice(1)) await expect(dialog).toContainText(each);
}

/** The languages in the picker, and the one Enter takes. */
export const LANGUAGE = dialogsOn ? `${PICKER_ITEM} [data-language-name]` : PICKER_ITEM;
export const PICKED_LANGUAGE = dialogsOn
  ? `${PICKER_ITEM}[data-focused] [data-language-name]`
  : `${PICKER_ITEM}[aria-selected=true]`;
export const VERSION = dialogsOn
  ? `${DIALOG} [role=option], ${DIALOG} [role=row]`
  : ".version-list li";
export const VERSION_TEXT = dialogsOn ? ".tn-version-text pre" : ".version-preview";

/** Has the versions dialog show the picked version's text itself, where it opens on what restoring
 * it would change. */
export async function wholeVersion(page: Page): Promise<void> {
  if (dialogsOn) await page.locator(DIALOG).getByText("전체 내용", { exact: true }).click();
}

/** How a version is named: to the minute, where the plain dialog has the seconds and the end too. */
export const versionName = (react: RegExp, plain: string) => (dialogsOn ? react : plain);

/** The contrast of `target`'s text with what it is painted on, whatever gives the colours: read as
 * pixels, for WebKit gives `color-mix()` as `color(srgb …)`. */
export function textContrast(target: Locator): Promise<number> {
  return target.evaluate((el) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const painted = [getComputedStyle(el).color];
    for (let at: Element | null = el; at; at = at.parentElement)
      painted.push(getComputedStyle(at).backgroundColor);
    const luminance = (colours: string[]) => {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 1, 1);
      for (const colour of colours.toReversed()) {
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
    };
    const [text, ground] = [luminance(painted), luminance(painted.slice(1))];
    return Math.max(text, ground) / Math.min(text, ground);
  });
}

export type TabState = "active" | "dirty" | "failed" | "external" | "trashed" | "dragging-out";

/** Whether `tab` says it is `state`: by its class, or on React's bar by what it shows. */
export async function expectTab(
  tab: Locator,
  state: TabState,
  on = true,
  options?: { timeout?: number },
): Promise<void> {
  if (!tabsOn) {
    const named = new RegExp(`\\b${state}\\b`);
    if (on) await expect(tab).toHaveClass(named, options);
    else await expect(tab).not.toHaveClass(named, options);
    return;
  }
  await expect(tab).toHaveCount(1, options);
  const shown = {
    active: () => tab.evaluate((el) => el.hasAttribute("data-selected")),
    dirty: () => tab.getByLabel("저장 안 됨").isVisible(),
    failed: () => tab.getByText("저장 실패", { exact: true }).isVisible(),
    // Its only icon, but for the warning of a failed save.
    external: async () => (await tab.locator("[role=tab] svg").count()) > 0,
    trashed: () => tab.getByText("휴지통", { exact: true }).isVisible(),
    "dragging-out": () => tab.evaluate((el) => /(^|\s)ui:text-muted(\s|$)/.test(el.className)),
  };
  await expect.poll(shown[state], { timeout: 5000, ...options }).toBe(on);
}

/** How 녕 comes to the editor behind 안 (`composeThen`).
 * - `composed`: composition events, ended inside the blur the editor is given.
 * - `composed, ended late`: the same, ended a moment after the blur.
 * - `composed, never ended`: an input method that sends no `compositionend`.
 * - `replaced`: Safari's Korean input method, which rewrites the syllable with no composition; what
 *   comes next comes before the editor has been told of the last rewrite. */
export const HANGUL_PATHS = [
  "composed",
  "composed, ended late",
  "composed, never ended",
  "replaced",
] as const;
export type HangulPath = (typeof HANGUL_PATHS)[number];

/** Types 녕 behind 안, the text of the editor's first line, and does `next` in the same turn as the
 * last key: picks a menu item, or clicks what a selector finds (with the middle button). `press`
 * clicks in the turn after it, as a real press does. Returns what the editor had read of its text
 * by then. */
export function composeThen(
  page: Page,
  path: HangulPath,
  next: { menu: string } | { click: string } | { press: string } | { middleClick: string },
): Promise<string> {
  return page.evaluate(
    async ({ path, next }) => {
      const { app, backend } = window.__tote;
      const dom = app.view.contentDOM;
      const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
      const fire = (type: "beforeinput" | "input", inputType: string, data: string | null) =>
        dom.dispatchEvent(
          new InputEvent(type, { bubbles: true, cancelable: true, inputType, data }),
        );
      const composition = (type: string, data: string) =>
        dom.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
      /** The line's text from its second character on becomes `text`, as the browser writes it. */
      const write = (text: string) => {
        const node = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT).nextNode()!;
        node.nodeValue = `안${text}`;
        document.getSelection()!.collapse(node, 1 + text.length);
      };
      const go = () => {
        if ("menu" in next) backend.menu(next.menu);
        else if ("click" in next) document.querySelector<HTMLElement>(next.click)!.click();
        else if ("press" in next) document.querySelector<HTMLElement>(next.press)!.click();
        else
          document
            .querySelector(next.middleClick)!
            .dispatchEvent(
              new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
            );
      };
      if (path === "replaced") {
        for (const text of ["ㄴ", "녀", "녕"]) {
          await tick();
          const inputType = text === "ㄴ" ? "insertText" : "insertReplacementText";
          fire("beforeinput", inputType, text);
          write(text);
          fire("input", inputType, text);
        }
        if ("press" in next) await tick();
        const read = app.view.state.doc.toString();
        go();
        return read;
      }
      composition("compositionstart", "");
      for (const text of ["ㄴ", "녀", "녕"]) {
        await tick();
        composition("compositionupdate", text);
        fire("beforeinput", "insertCompositionText", text);
        write(text);
        fire("input", "insertCompositionText", text);
      }
      // As recorded of WKWebView (src/editor/ime.ts): the composed text is taken out and put back.
      const end = () => {
        fire("beforeinput", "deleteCompositionText", null);
        write("");
        fire("input", "deleteCompositionText", null);
        fire("beforeinput", "insertFromComposition", "녕");
        write("녕");
        fire("input", "insertFromComposition", "녕");
        composition("compositionend", "녕");
      };
      if (path === "composed") dom.addEventListener("blur", end, { once: true });
      if (path === "composed, ended late")
        dom.addEventListener("blur", () => setTimeout(end, 20), { once: true });
      if ("press" in next) await tick();
      const read = app.view.state.doc.toString();
      go();
      return read;
    },
    { path, next },
  );
}
