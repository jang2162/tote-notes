import type { Page } from "@playwright/test";

import { fakeMemo } from "../../../src/backend/fake";
import { menu, start } from "../helpers";
import { expect, test } from "./parts";

// That 빠른 열기 and the language picker always have an entry picked for Enter, however the text was
// edited: the part's own doing, watched here through upgrades of `@develma/ui`. The rest is
// quick-open and language.spec.ts's, run with the parts on too.

test.use({ parts: ["quick", "dialogs"] });

const memos = {
  a: fakeMemo("회의록.md", "첫째", { modifiedMs: 2 }),
  b: fakeMemo("회의 준비.md", "둘째", { modifiedMs: 1 }),
};

test("Enter that ends a composition opens nothing; the next one does", async ({ page }) => {
  await start(page, { memos });
  await menu(page, "quick-open");
  const box = page.getByRole("dialog", { name: "빠른 열기" });
  const input = box.locator("input");
  await input.fill("회의록");
  // WebKit's: the composition has ended already, and only the key code says so.
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: false, keyCode: 229 });
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(box).toHaveCount(1);
  await input.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(page.locator(".cm-content")).toHaveText("첫째");
});

test("Enter with nothing typed opens the first memo", async ({ page }) => {
  await start(page, { memos });
  await menu(page, "quick-open");
  await expect(page.locator("[role=menuitem][data-focused] [data-quick-name]")).toHaveText(
    "회의록.md",
  );
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-content")).toHaveText("첫째");
});

type Edit = [inputType: string, value: string];

/** Edits the focused field as WebKit reports it. */
const edit = (page: Page, edits: Edit[]) =>
  page.evaluate(async (all) => {
    const input = document.activeElement as HTMLInputElement;
    // React sees a value set past its own setter as typed.
    const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
    for (const [inputType, value] of all) {
      const said = { bubbles: true, inputType, data: value.slice(-1) };
      input.dispatchEvent(new InputEvent("beforeinput", { ...said, cancelable: true }));
      set!.call(input, value);
      input.dispatchEvent(new InputEvent("input", said));
      // The next key comes after the list is drawn.
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }, edits);

// 두벌식 in WKWebView sends no composition events: a jamo starts a syllable (`insertText`) or the
// last syllable is replaced (`insertReplacementText`).
const typed = "insertText";
const replaced = "insertReplacementText";
const HANGUL: Record<string, Edit[]> = {
  배포: [
    [typed, "ㅂ"],
    [replaced, "배"],
    [replaced, "뱊"],
    [replaced, "배"],
    [typed, "배포"],
  ],
  회의: [
    [typed, "ㅎ"],
    [replaced, "호"],
    [replaced, "회"],
    [replaced, "횡"],
    [replaced, "회"],
    [typed, "회으"],
    [replaced, "회의"],
  ],
  순서: [
    [typed, "ㅅ"],
    [replaced, "수"],
    [replaced, "순"],
    [typed, "순ㅅ"],
    [replaced, "순서"],
  ],
};
const named = {
  a: fakeMemo("배포 순서.md", "배포", { modifiedMs: 2 }),
  b: fakeMemo("주간 회의 준비.md", "회의", { modifiedMs: 1 }),
};
const picked = (page: Page) => page.locator("[role=menuitem][data-focused]");

for (const [word, edits, opened] of [
  ["배포", HANGUL.배포, "배포"],
  ["회의", HANGUL.회의, "회의"],
  ["순서", HANGUL.순서, "배포"],
  ["a word pasted", [["insertFromPaste", "회의"]], "회의"],
  [
    "a word with its last letter deleted",
    [
      [typed, "회"],
      [typed, "회의"],
      [typed, "회의x"],
      ["deleteContentBackward", "회의"],
    ],
    "회의",
  ],
] as [string, Edit[], string][])
  test(`Enter opens the memo found by ${word}`, async ({ page }) => {
    await start(page, { memos: named });
    await menu(page, "quick-open");
    await expect(picked(page).locator("[data-quick-name]")).toHaveText("배포 순서.md");
    await edit(page, edits);
    await expect(picked(page)).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".cm-content")).toHaveText(opened);
  });

test("Enter runs the command found by Hangul", async ({ page }) => {
  await start(page, { memos: named });
  await menu(page, "quick-open");
  await expect(picked(page)).toHaveCount(1);
  await edit(page, [
    [typed, ">"],
    [typed, ">ㅅ"],
    [replaced, ">새"],
    [replaced, ">샘"],
    [replaced, ">새"],
    [typed, ">새메"],
    [replaced, ">새멤"],
    [replaced, ">새메"],
    [typed, ">새메모"],
    [typed, ">새메모x"],
    ["deleteContentBackward", ">새메모"],
  ]);
  await expect(picked(page)).toContainText("새 메모");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(".cm-content")).toHaveText("");
});

test("the language found by a replaced letter is picked, and the current one once it is deleted", async ({
  page,
}) => {
  await start(page, { memos: named });
  await page.locator(".memo-row", { hasText: "배포" }).click();
  await page.locator(".status-language").click();
  await expect(picked(page)).toContainText("현재");
  const current = (await picked(page).textContent())!;
  await edit(page, [
    [typed, "p"],
    [typed, "pythom"],
    [replaced, "python"],
  ]);
  await expect(picked(page)).toContainText("Python");
  await edit(page, [["deleteContentBackward", ""]]);
  await expect(picked(page)).toHaveText(current);
});

test("the language picker opened by the mouse shows the current language, past the first ones", async ({
  page,
}) => {
  await start(page, { memos: named });
  await page.locator(".memo-row", { hasText: "배포" }).click();
  await page.locator(".status-language").click();
  await expect(picked(page)).toContainText("현재");
  await expect(picked(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.type("python");
  await expect(picked(page)).toContainText("Python");
  await page.locator("[role=dialog] input").fill("");
  await expect(picked(page)).toContainText("현재");
  await expect(picked(page)).toBeInViewport({ ratio: 1 });
});
