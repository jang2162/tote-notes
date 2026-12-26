import { expect, test, type Page } from "@playwright/test";

import { menu, startWindows, TAB, TAB_CLOSE } from "./helpers";

// 안녕 typed into a new memo, and the tab closed while 녕 has only just come or is still being
// composed: ⌘W right after the last key. The editor lets go of the tab before it is written
// (`AppController.letGo`), and must have read the syllable by then.

/** How 녕 comes to the editor.
 * - `composed`: composition events, ended inside the blur the close gives the editor.
 * - `composed, ended late`: the same, ended a moment after the blur.
 * - `composed, never ended`: an input method that sends no `compositionend`.
 * - `replaced`: Safari's Korean input method, which rewrites the syllable with no composition; the
 *   close comes before the editor has been told of the last rewrite. */
const PATHS = ["composed", "composed, ended late", "composed, never ended", "replaced"] as const;
type Path = (typeof PATHS)[number];

/** What takes the tab away. `move`: 「탭을 새 창으로 이동」, which lets go of it the same way. */
const WAYS = ["menu", "close button", "middle button", "move"] as const;
type Way = (typeof WAYS)[number];

/** Returns what the editor had read of the line when the tab was told to go. */
function typeAndLeave(page: Page, path: Path, way: Way): Promise<string> {
  return page.evaluate(
    async ({ path, way, tabSelector, closeSelector }) => {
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
      const leave = () => {
        const tab = document.querySelector<HTMLElement>(tabSelector)!;
        if (way === "menu") backend.menu("close-tab");
        else if (way === "move") backend.menu("move-tab-to-new-window");
        else if (way === "close button")
          document.querySelector<HTMLElement>(closeSelector)!.click();
        else
          tab.dispatchEvent(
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
        const read = app.view.state.doc.toString();
        leave();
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
      const read = app.view.state.doc.toString();
      leave();
      return read;
    },
    { path, way, tabSelector: TAB, closeSelector: TAB_CLOSE },
  );
}

for (const way of WAYS)
  for (const path of PATHS)
    test(`the last syllable is kept: ${path}, then ${way}`, async ({ context }) => {
      const page = await startWindows(context, { memos: {} });
      await menu(page, "new-memo");
      await expect(page.locator(".cm-content")).toBeFocused();
      await page.keyboard.insertText("안");
      await expect(page.locator(".cm-content")).toHaveText("안");
      const moved = way === "move" ? context.waitForEvent("page") : null;
      // The last syllable is in the page and not in the editor yet: the change is still to be read.
      expect(await typeAndLeave(page, path, way)).toBe("안녀");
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
