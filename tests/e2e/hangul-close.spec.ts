import { expect, test } from "@playwright/test";

import { composeThen, HANGUL_PATHS, menu, startWindows, TAB, TAB_CLOSE } from "./helpers";

// 안녕 typed into a new memo, and the tab closed while 녕 has only just come or is still being
// composed: ⌘W right after the last key. The editor lets go of the tab before it is written
// (`AppController.letGo`), and must have read the syllable by then.

/** What takes the tab away. `move`: 「탭을 새 창으로 이동」, which lets go of it the same way. */
const WAYS = {
  menu: { menu: "close-tab" },
  "close button": { click: TAB_CLOSE },
  "middle button": { middleClick: TAB },
  move: { menu: "move-tab-to-new-window" },
} as const;

for (const [way, leave] of Object.entries(WAYS))
  for (const path of HANGUL_PATHS)
    test(`the last syllable is kept: ${path}, then ${way}`, async ({ context }) => {
      const page = await startWindows(context, { memos: {} });
      await menu(page, "new-memo");
      await expect(page.locator(".cm-content")).toBeFocused();
      await page.keyboard.insertText("안");
      await expect(page.locator(".cm-content")).toHaveText("안");
      const moved = way === "move" ? context.waitForEvent("page") : null;
      // The last syllable is in the page and not in the editor yet: the change is still to be read.
      expect(await composeThen(page, path, leave)).toBe("안녀");
      await expect(page.locator(TAB)).toHaveCount(0);
      const saved = () =>
        page.evaluate(() => {
          const { backend } = window.__tote;
          return Object.entries(backend.data.memos).map(([id, memo]) => [
            memo.file,
            backend.memoText(id),
          ]);
        });
      if (moved) {
        const second = await moved;
        await expect(second.locator(".cm-content")).toHaveText("안녕");
        expect((await saved()).map(([, text]) => text)).toEqual(["안녕"]);
      } else expect(await saved()).toEqual([["안녕.md", "안녕"]]);
    });
