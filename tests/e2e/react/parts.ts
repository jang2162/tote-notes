import { expect, type Locator, type Page, test as base } from "@playwright/test";

import type { ReactPart } from "../../../src/ui/react-parts";
import { menu } from "../helpers";

/** Tests of the parts drawn with React, turned on here whatever the run's `TOTE_REACT_PARTS`. */
export const test = base.extend<{ parts: ReactPart[] }>({
  parts: [["settings", "tabs"], { option: true }],
  storageState: async ({ baseURL, parts }, use) => {
    const localStorage = [{ name: "tote.react-parts", value: parts.join(",") }];
    await use({ cookies: [], origins: [{ origin: baseURL!, localStorage }] });
  },
  // What React says of a mistake in these parts, it says on the console alone.
  page: async ({ page }, use) => {
    const said: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /useEffect|React|component|hook/i.test(message.text()))
        said.push(message.text());
    });
    await use(page);
    expect(said).toEqual([]);
  },
});

export { expect };

// React's tabs, whatever the run's `TOTE_REACT_PARTS`: those of `helpers.ts` follow it.
export const TAB = "[data-doc-tab]";
export const ACTIVE_TITLE = `${TAB}[data-selected] [data-doc-tab-name]`;
export const TAB_BAR = ".tn-tabbar";

export const settingsDialog = (page: Page) =>
  page.getByRole("dialog", { name: "설정", exact: true });

/** Picks the section whose tab reads `name`. */
export async function section(dialog: Locator, name: string): Promise<void> {
  await dialog.getByRole("tab", { name, exact: true }).click();
}

/** Opens the settings screen on the section whose tab reads `name`. */
export async function openSection(page: Page, name: string): Promise<Locator> {
  await menu(page, "settings");
  const dialog = settingsDialog(page);
  await section(dialog, name);
  return dialog;
}

/** The switch named `name`, by what the mouse presses: its input is not drawn. */
export const switchBox = (dialog: Locator, name: string) =>
  dialog.locator("label", { has: dialog.page().getByRole("switch", { name, exact: true }) });

/** Keeps every `patchSettings` the page sends; the first `failures` of them are refused. */
export async function trackPatches(page: Page, failures = 0): Promise<() => Promise<object[]>> {
  await page.evaluate((count) => {
    const backend = window.__tote.backend;
    const patchSettings = backend.patchSettings.bind(backend);
    const kept = { patches: [] as object[], failures: count };
    Object.assign(window, { kept });
    backend.patchSettings = (patch) => {
      kept.patches.push(patch);
      return kept.failures-- > 0
        ? Promise.reject(new Error("디스크가 가득 찼습니다"))
        : patchSettings(patch);
    };
  }, failures);
  return () =>
    page.evaluate(() => (window as unknown as { kept: { patches: object[] } }).kept.patches);
}

/** The CSS variable `name` the page is drawn with. */
export const cssVariable = (page: Page, name: string) =>
  page.evaluate(
    (variable) =>
      getComputedStyle(document.documentElement).getPropertyValue(variable).trim().toLowerCase(),
    name,
  );
