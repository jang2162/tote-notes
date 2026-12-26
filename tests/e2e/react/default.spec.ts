import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, test, type Page } from "@playwright/test";

import { fakeMemo } from "../../../src/backend/fake";
import { REACT_PARTS, REACT_PARTS_KEY, type ReactPart } from "../../../src/ui/react-parts";
import { menu, start } from "../helpers";

// The page as a release builds it, a stable version as much as a preview: nothing names a part, in
// the build or in the storage, and nothing in it knows its version.

test.use({ storageState: { cookies: [], origins: [] } });

const dist = mkdtempSync(join(tmpdir(), "tote-dist-"));
test.beforeAll(async () => {
  test.setTimeout(120_000);
  const env = { ...process.env };
  delete env.VITE_REACT_PARTS;
  const vite = ["node_modules/vite/bin/vite.js", "build", "--outDir", dist, "--logLevel=error"];
  await promisify(execFile)("node", vite, { env });
});
test.afterAll(() => rmSync(dist, { recursive: true, force: true }));

/** Opens the built page, not the dev server's; the server still gives the bundled extensions. */
async function open(page: Page, stored?: string): Promise<void> {
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    const path = join(dist, pathname === "/" ? "index.html" : pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fallback();
  });
  if (stored !== undefined)
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
      REACT_PARTS_KEY,
      stored,
    ] as const);
  await start(page, { memos: { a: fakeMemo("장보기.md", "우유") } });
  await page.locator(".memo-row").click();
  await expect(page.locator(".cm-content")).toContainText("우유");
}

/** The parts drawn with React, each told by something only its React screen has. */
async function drawn(page: Page): Promise<Set<ReactPart>> {
  const found = new Set<ReactPart>();
  const look = async (part: ReactPart, react: string, plain: string) => {
    await expect(page.locator(`${react}, ${plain}`).first()).toBeAttached();
    if ((await page.locator(react).count()) > 0) found.add(part);
  };
  await look("tabs", "[data-doc-tab]", ".tab");
  await look("lists", ".memo-pane.tn-lists", ".memo-pane:not(.tn-lists)");
  await look("bars", ".tn-statusbar", ".statusbar:not(.tn-statusbar *)");
  await look("sidebar", ".ws-switcher [data-ui-density]", ".ws-switcher > button");
  const dialog = ":is([role=dialog], [role=alertdialog]):not(.modal)";
  for (const [part, command] of [
    ["settings", "settings"],
    ["quick", "quick-open"],
    ["dialogs", "rename"],
  ] as const) {
    await menu(page, command);
    await look(part, dialog, ".modal");
    await page.keyboard.press("Escape");
    await expect(page.locator(`.modal, ${dialog}`)).toHaveCount(0);
  }
  return found;
}

test("a build that names no part draws every one of them with React", async ({ page }) => {
  await open(page);
  expect(await drawn(page)).toEqual(new Set(REACT_PARTS));
});

test("parts named in the storage are the ones drawn, and an empty name is none", async ({
  page,
  context,
}) => {
  await open(page, "settings,bars");
  expect(await drawn(page)).toEqual(new Set(["settings", "bars"]));
  const plain = await context.newPage();
  await open(plain, "");
  expect(await drawn(plain)).toEqual(new Set());
});
