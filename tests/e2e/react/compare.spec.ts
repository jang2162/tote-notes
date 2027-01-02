import type { Page } from "@playwright/test";

import { fakeFile, fakeMemo, type FakeData } from "../../../src/backend/fake";
import { memoWrites, menu, paneSession, start, writesSettled } from "../helpers";
import { expect, test } from "./parts";

// 이전 버전 and 비교…: what would come and go, seen before it is picked. How two texts are matched up
// is in src/core/line-diff.test.ts, and what an answer does to the files in src/app/docs.test.ts.

test.use({ parts: ["dialogs", "bars"] });

const editor = (page: Page) => page.locator(".cm-content");
const memoText = (page: Page) => page.evaluate(() => window.__tote.backend.memoText("a"));
const session = paneSession([[{ kind: "memo", memoId: "a" }]]);

/** Another app writes `text` into memo `a`; `heard`: and the watcher says so. */
const writeElsewhere = (page: Page, text: string | Uint8Array, heard = true) =>
  page.evaluate(
    ([data, said]) => {
      const { backend } = window.__tote;
      Object.assign(backend.data.memos.a, { data, modifiedMs: 900 });
      if (said) backend.outside({ kind: "workspace", changes: [{ kind: "modified", id: "a" }] });
    },
    [fakeFile(text), heard] as const,
  );

test.describe("이전 버전", () => {
  const dialog = (page: Page) => page.getByRole("dialog", { name: "‘회의’ 이전 버전" });
  const outcome = (page: Page) => dialog(page).getByRole("status");
  const restore = (page: Page) => dialog(page).getByRole("button", { name: "이 버전 복원" });
  const seed: Partial<FakeData> = {
    memos: { a: fakeMemo("회의.md", "제목\n하나\n둘\n셋") },
    session,
    backups: {
      a: [
        { snapshot: "20261011-090000", file: "회의.md", text: "제목\n하나\n셋\n넷\n다섯" },
        { snapshot: "20261012-102000", file: "회의.md", text: "제목\n하나\n둘\n셋" },
      ],
    },
  };

  async function open(page: Page, patch: Partial<FakeData> = {}) {
    await start(page, { ...seed, ...patch });
    await expect(editor(page)).toContainText("하나");
    await menu(page, "versions");
    await expect(dialog(page).getByRole("listbox").locator(":focus")).toBeVisible();
  }

  test("says what restoring would bring and take, and has nothing to restore where nothing differs", async ({
    page,
  }) => {
    await open(page);
    await expect(outcome(page)).toHaveText("현재 내용과 같습니다");
    await expect(restore(page)).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();

    await page.keyboard.press("ArrowDown");
    await expect(outcome(page)).toHaveText("복원하면 2줄 추가, 1줄 삭제");
    // Told apart without the colours, by the screen reader too.
    const changes = dialog(page).getByRole("group", { name: "변경 내용" });
    await expect(changes.locator("del")).toHaveText("복원하면 삭제되는 줄둘");
    await expect(changes.locator("ins")).toHaveText("복원하면 추가되는 줄넷다섯");
    await dialog(page).getByText("전체 내용", { exact: true }).click();
    await expect(dialog(page).getByRole("group", { name: "전체 내용" })).toHaveText(
      "제목 하나 셋 넷 다섯",
    );
    await restore(page).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(editor(page)).toHaveText("제목하나셋넷다섯");
    await page.keyboard.press("Meta+z");
    await expect(editor(page)).toHaveText("제목하나둘셋");
  });

  test("counts against the memo as it is, written by another app meanwhile too", async ({
    page,
  }) => {
    await open(page);
    await page.keyboard.press("ArrowDown");
    await expect(outcome(page)).toHaveText("복원하면 2줄 추가, 1줄 삭제");
    await writeElsewhere(page, "제목\n하나\n셋\n넷");
    await expect(outcome(page)).toHaveText("복원하면 1줄 추가");
    await restore(page).click();
    await expect(editor(page)).toHaveText("제목하나셋넷다섯");
    await page.keyboard.press("Meta+z");
    await expect(editor(page)).toHaveText("제목하나셋넷");
  });

  test("goes when the memo is no text any more", async ({ page }) => {
    await open(page);
    await writeElsewhere(page, new Uint8Array([0x47, 0x00, 0x11]));
    await expect(dialog(page)).toHaveCount(0);
  });

  test("tells lines apart that differ in spaces alone", async ({ page }) => {
    const text = "제목\n하나 \n둘\n셋";
    await open(page, { backups: { a: [{ snapshot: "20261011-090000", file: "회의.md", text }] } });
    await expect(outcome(page)).toHaveText("복원하면 1줄 추가, 1줄 삭제 · 공백만 다릅니다");
    await expect(dialog(page).locator("ins")).toContainText("하나·");
  });
});

test.describe("비교…", () => {
  const dialog = (page: Page) => page.getByRole("dialog", { name: "‘회의’ 비교" });
  const counts = (page: Page) => dialog(page).getByRole("status").last();
  const banner = (page: Page) => page.locator(".banner");
  const TAKE = "파일 버전 사용";
  const KEEP = "내 변경 사항 사용";

  /** 「제목, 하나, 둘」 with 「내 줄」 typed after it, and another app's `theirs`. */
  async function conflict(page: Page, theirs: string | Uint8Array): Promise<void> {
    await start(page, { memos: { a: fakeMemo("회의.md", "제목\n하나\n둘") }, session });
    await expect(editor(page)).toContainText("하나");
    await page.evaluate(
      ([data]) => {
        const { app, backend } = window.__tote;
        const end = app.view.state.doc.length;
        app.view.dispatch({
          changes: { from: end, insert: "\n내 줄" },
          selection: { anchor: end + 4 },
          userEvent: "input.type",
        });
        Object.assign(backend.data.memos.a, { data, modifiedMs: 900 });
        backend.outside({ kind: "workspace", changes: [{ kind: "modified", id: "a" }] });
      },
      [fakeFile(theirs)] as const,
    );
    await expect(banner(page)).toBeVisible();
  }
  const compare = async (page: Page) => {
    await banner(page).getByRole("button", { name: "비교…" }).click();
    await expect(dialog(page)).toBeVisible();
  };

  test("shows both texts, with the keys on 닫기; closed, the banner still asks", async ({
    page,
  }) => {
    await conflict(page, "제목\n하나\n파일 줄\n둘");
    await compare(page);
    await expect(counts(page)).toHaveText(/내 변경 사항에만 있는 1줄.*파일에만 있는 1줄/);
    await expect(dialog(page).locator("del")).toHaveText("내 변경 사항에만 있는 줄내 줄");
    await expect(dialog(page).locator("ins")).toHaveText("파일에만 있는 줄파일 줄");
    await expect(dialog(page).getByRole("button", { name: "닫기" }).last()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(banner(page)).toBeVisible();
    await writesSettled(page);
    expect(await memoWrites(page, "a")).toBe(0);
    await expect(editor(page)).toBeFocused();
  });

  for (const [pick, text, undone] of [
    [TAKE, "제목\n파일 줄", "제목\n하나\n둘\n내 줄"],
    [KEEP, "제목\n하나\n둘\n내 줄", "제목\n파일 줄"],
  ])
    test(`${pick} in the window is the banner's answer, and ⌘Z takes it back`, async ({ page }) => {
      await conflict(page, "제목\n파일 줄");
      await compare(page);
      await dialog(page).getByRole("button", { name: pick }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(banner(page)).toBeHidden();
      await expect.poll(() => memoText(page)).toBe(text);
      await page.keyboard.press("Meta+z");
      await expect.poll(() => memoText(page)).toBe(undone);
    });

  test("written again while the window is open, the file is shown as it is now", async ({
    page,
  }) => {
    await conflict(page, "제목\n하나\n둘\n파일 줄");
    await compare(page);
    await expect(dialog(page)).not.toContainText("다시 변경");
    await writeElsewhere(page, "제목\n새 파일 줄");
    await expect(dialog(page).locator("ins")).toContainText("새 파일 줄");
    await expect(dialog(page)).toContainText("비교하는 동안 파일이 다시 변경되어");
    await dialog(page).getByRole("button", { name: TAKE }).click();
    await expect(editor(page)).toHaveText("제목새 파일 줄");
  });

  for (const pick of [TAKE, KEEP])
    test(`${pick} is not done over a text the window did not show`, async ({ page }) => {
      await conflict(page, "제목\n파일 줄");
      await compare(page);
      // The watcher has not said so by the press.
      await writeElsewhere(page, "제목\n새 파일 줄", false);
      await dialog(page).getByRole("button", { name: pick }).click();
      await expect(dialog(page)).toContainText("비교하는 동안 파일이 다시 변경되어");
      await expect(dialog(page).locator("ins")).toContainText("새 파일 줄");
      expect(await memoText(page)).toBe("제목\n새 파일 줄");
      await expect(editor(page)).toHaveText("제목하나둘내 줄");
      await dialog(page).getByRole("button", { name: pick }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(editor(page)).toHaveText(pick === TAKE ? "제목새 파일 줄" : "제목하나둘내 줄");
    });

  test("goes when the file is deleted, and the banner says so", async ({ page }) => {
    await conflict(page, "제목\n파일 줄");
    await compare(page);
    await page.evaluate(() => {
      const { backend } = window.__tote;
      delete backend.data.memos.a;
      const change = { kind: "removed", id: "a", file: "회의.md" } as const;
      backend.outside({ kind: "workspace", changes: [change] });
    });
    await expect(dialog(page)).toHaveCount(0);
    await expect(banner(page).getByRole("button")).toHaveText(["다시 저장"]);
    await expect(editor(page)).toHaveText("제목하나둘내 줄");
  });

  test("says so when the texts are the same and only the line endings are not", async ({
    page,
  }) => {
    await conflict(page, "제목\r\n하나\r\n둘\r\n내 줄");
    await compare(page);
    await expect(counts(page)).toHaveText("내용은 같고 줄바꿈 형식만 다릅니다");
    await expect(dialog(page).locator("ins, del")).toHaveCount(0);
  });

  test("a file that is no text has nothing to compare, and the banner has its answers", async ({
    page,
  }) => {
    await conflict(page, new Uint8Array([0x47, 0x00, 0x11]));
    await banner(page).getByRole("button", { name: "비교…" }).click();
    await expect(page.locator(".status-message")).toHaveText(
      "파일을 텍스트로 열 수 없어 비교할 수 없습니다",
    );
    await expect(dialog(page)).toHaveCount(0);
    await expect(banner(page).getByRole("button")).toHaveText(["비교…", TAKE, KEEP]);
  });

  test("an external file is compared too", async ({ page }) => {
    await start(page, { files: { "/x/회의": fakeFile("v1") }, picks: ["/x/회의"] });
    await menu(page, "open-file");
    await expect(editor(page)).toHaveText("v1");
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.insertText(" mine");
    await page.evaluate(
      ([data]) => {
        const { backend } = window.__tote;
        backend.data.files["/x/회의"] = data;
        backend.outside({ kind: "external", path: "/x/회의", state: "modified" });
      },
      [fakeFile("v2")] as const,
    );
    await compare(page);
    await expect(dialog(page).locator("ins")).toContainText("v2");
    await dialog(page).getByRole("button", { name: KEEP }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => window.__tote.backend.fileText("/x/회의")))
      .toBe("v1 mine");
  });
});
