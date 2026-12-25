import { expect, test, type Page } from "@playwright/test";

import { fakeFile } from "../../src/backend/fake";
import { menu, quietErrors, ready, sessionPane, start, writesSettled } from "./helpers";

test("an external file keeps a draft across a restart and is written only on ⌘S", async ({
  page,
}) => {
  await start(page, { files: { "/x/a.sh": fakeFile("echo hi\n") }, picks: ["/x/a.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".tab.active .tab-title")).toHaveText("a.sh");
  // The tab shows before its text, which is still being read.
  await expect(page.locator(".cm-content")).toContainText("echo hi");
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type("echo more");
  await expect(page.locator(".tab.active")).toHaveClass(/dirty/);
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.drafts["/x/a.sh"] !== undefined))
    .toBe(true);
  expect(await page.evaluate(() => window.__tote.backend.fileText("/x/a.sh"))).toBe("echo hi\n");
  // The session is written a second after the last change; reload only once it lists the tab.
  await expect
    .poll(async () =>
      (await sessionPane(page)).tabs.some(
        (tab) => tab.kind === "external" && tab.path === "/x/a.sh",
      ),
    )
    .toBe(true);

  await page.reload();
  await ready(page);
  await expect(page.locator(".tab.active")).toHaveClass(/dirty/);
  await menu(page, "save");
  await expect(page.locator(".tab.active")).not.toHaveClass(/dirty/);
  expect(await page.evaluate(() => window.__tote.backend.fileText("/x/a.sh"))).toBe(
    "echo hi\necho more",
  );
  expect(await page.evaluate(() => window.__tote.backend.data.drafts)).toEqual({});
});

test("closing an edited external file asks first", async ({ page }) => {
  await start(page, { files: { "/x/a.sh": fakeFile("old") }, picks: ["/x/a.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.type("!");
  await menu(page, "close-tab");
  await page.getByRole("button", { name: "취소" }).click();
  await expect(page.locator(".tab")).toHaveCount(1);
  await menu(page, "close-tab");
  await expect(page.getByRole("button", { name: "버리기", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "변경 사항 버리기" }).click();
  await expect(page.locator(".tab")).toHaveCount(0);
  expect(await page.evaluate(() => window.__tote.backend.fileText("/x/a.sh"))).toBe("old");
  expect(await page.evaluate(() => window.__tote.backend.data.drafts)).toEqual({});
});

/** Holds the answers of `importMemo` — the copy is made at once, as the native side makes it when
 * it is asked — until the returned function is called. */
async function holdImports(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const importMemo = backend.importMemo.bind(backend);
    const held = new Promise<void>((resolve) => Object.assign(window, { releaseImports: resolve }));
    backend.importMemo = async (...args) => {
      const info = await importMemo(...args);
      await held;
      return info;
    };
  });
  return () =>
    page.evaluate(() => (window as unknown as { releaseImports(): void }).releaseImports());
}

// The memo counts the text it takes over as saved, so it must be what the import wrote: keys
// typed while the copy is made are dropped, as those typed while a tab loads are.
test("keys typed while a file is imported do not end up unsaved in the memo", async ({ page }) => {
  await start(page, { files: { "/x/deploy.sh": fakeFile("echo hi") }, picks: ["/x/deploy.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(".cm-content")).toHaveText("echo hi");
  await page.keyboard.press("Meta+ArrowDown");
  const release = await holdImports(page);
  await menu(page, "import");
  // The editor has let go of the tab: there is nothing for the keys to go into.
  await expect(page.locator(".cm-content")).toBeHidden();
  await page.keyboard.type("xy");
  await release();
  await expect(page.locator(".tab.active")).not.toHaveClass(/external/);
  await expect(page.locator(".cm-content")).toBeFocused();
  await writesSettled(page);
  const saved = await page.evaluate(() => window.__tote.backend.memoTextByFile("deploy.sh"));
  await expect(page.locator(".cm-content")).toHaveText(saved ?? "");
  expect(saved).toBe("echo hi");
  expect(await page.evaluate(() => window.__tote.backend.data.drafts)).toEqual({});
  // The memo takes the keys once it is there, and what is typed is saved: the memo holds the text
  // the import wrote, so its first save is no other app's change to ask about.
  await page.keyboard.type("!");
  await expect(page.locator(".cm-content")).toHaveText("echo hi!");
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.memoTextByFile("deploy.sh")))
    .toBe("echo hi!");
  await expect(page.locator(".banner")).toBeHidden();
  // And its colours: only a tab the window has is kept a highlighter document, and the memo is
  // one. (That it is in the tab's place before it takes the text is docs.test.ts's to show: here
  // the language data arriving later would give it one all the same.)
  const kept = await page.evaluate(
    () => (window.__tote.app as unknown as { highlights: Map<unknown, unknown> }).highlights.size,
  );
  expect(kept).toBe(1);
});

test("picking 가져오기 twice while the first is on its way makes one memo", async ({ page }) => {
  await start(page, { files: { "/x/deploy.sh": fakeFile("echo hi") }, picks: ["/x/deploy.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toHaveText("echo hi");
  const release = await holdImports(page);
  await menu(page, "import");
  await menu(page, "import");
  await release();
  await expect(page.locator(".tab.active")).not.toHaveClass(/external/);
  await expect(page.locator(".memo-row")).toHaveCount(1);
  await expect(page.locator(".tab")).toHaveCount(1);
  expect(await page.evaluate(() => Object.keys(window.__tote.backend.data.memos).length)).toBe(1);
});

test("an import that fails gives the file's tab back, still editable", async ({ page }) => {
  const refused = "the import broke";
  await quietErrors(page, refused);
  await start(page, { files: { "/x/deploy.sh": fakeFile("echo hi") }, picks: ["/x/deploy.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toHaveText("echo hi");
  await page.keyboard.press("Meta+ArrowDown");
  await page.evaluate((message) => {
    window.__tote.backend.importMemo = () => Promise.reject(new Error(message));
  }, refused);
  await menu(page, "import");
  await expect(page.locator(".status-message")).toHaveText(`오류: ${refused}`);
  await expect(page.locator(".tab.active")).toHaveClass(/external/);
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.type("!");
  await expect(page.locator(".cm-content")).toHaveText("echo hi!");
});

test("importing turns the tab into a memo and leaves the original alone", async ({ page }) => {
  await start(page, { files: { "/x/deploy.sh": fakeFile("echo hi\n") }, picks: ["/x/deploy.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".tab.active .tab-title")).toHaveText("deploy.sh");
  await menu(page, "import");
  await expect(page.locator(".memo-row .memo-name")).toHaveText(["deploy"]);
  await expect(page.locator(".tab.active")).not.toHaveClass(/external/);
  expect(await page.evaluate(() => window.__tote.backend.memoTextByFile("deploy.sh"))).toBe(
    "echo hi\n",
  );
  expect(await page.evaluate(() => window.__tote.backend.fileText("/x/deploy.sh"))).toBe(
    "echo hi\n",
  );
});

test("a file that is not text shows a placeholder", async ({ page }) => {
  await start(page, {
    files: { "/x/data.bin": fakeFile(new Uint8Array([1, 0, 2])) },
    picks: ["/x/data.bin"],
  });
  await menu(page, "open-file");
  // A text file whose bytes are not text: reading it again would fail the same way.
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
  await expect(page.getByRole("button", { name: "텍스트로 열기" })).toHaveCount(0);
});

// MPEG-TS starts with `G` and binary bytes. Rust tells it from its first bytes and refuses the read
// (`persist::read_text`, its tests count the bytes taken); the fake refuses the same way, and the
// page must not wait for bytes that never come.
const VIDEO = new Uint8Array([0x47, 0x00, 0x11, 0x10]);

test("a video named .ts sent by a tote command says it is not text, its bytes never sent", async ({
  page,
}) => {
  await start(page, { files: { "/x/녹화.ts": fakeFile(VIDEO), "/x/a.ts": fakeFile("let a;") } });
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const read = backend.readExternal.bind(backend);
    (window as unknown as { sent: number[] }).sent = [];
    backend.readExternal = async (...args) => {
      const bytes = await read(...args);
      (window as unknown as { sent: number[] }).sent.push(bytes.length);
      return bytes;
    };
    // What Finder's 「다음으로 열기」 queues too (`CliRequest::opened`).
    backend.data.pending = [{ kind: "external", path: "/x/녹화.ts" }];
    backend.poke();
  });
  await expect(page.locator(".tab.active .tab-title")).toHaveText("녹화.ts");
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
  await expect(page.getByRole("button", { name: "텍스트로 열기" })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { sent: number[] }).sent)).toEqual([]);
  // A TypeScript `.ts` beside it is text and opens.
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    backend.data.pending = [{ kind: "external", path: "/x/a.ts" }];
    backend.poke();
  });
  await expect(page.locator(".cm-content")).toHaveText("let a;");
});

test("a video named .ts over 100MB says it is not text instead of being scanned", async ({
  page,
}) => {
  await start(page, { files: { "/x/큰녹화.ts": fakeFile(VIDEO) } });
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const open = backend.openExternal.bind(backend);
    // Over the editor's limit: the tab goes to the large text viewer, whose scan refuses it.
    backend.openExternal = async (...args) => ({
      ...(await open(...args)),
      size: 200 * 1024 * 1024,
    });
    backend.data.pending = [{ kind: "external", path: "/x/큰녹화.ts" }];
    backend.poke();
  });
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
  await expect(page.locator(".large-text")).toHaveCount(0);
});

test("an open file another app turns into a video shows it is not text", async ({ page }) => {
  await start(page, { files: { "/x/a.ts": fakeFile("let a;") }, picks: ["/x/a.ts"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toHaveText("let a;");
  await page.evaluate(
    ([data]) => {
      const backend = window.__tote.backend;
      backend.data.files["/x/a.ts"] = data;
      backend.outside({ kind: "external", path: "/x/a.ts", state: "modified" });
    },
    [fakeFile(VIDEO)] as const,
  );
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
});

test("파일 버전 사용 of an edited file turned into a video shows it is not text", async ({
  page,
}) => {
  await start(page, { files: { "/x/a.ts": fakeFile("let a;") }, picks: ["/x/a.ts"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toHaveText("let a;");
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type(" let b;");
  await expect(page.locator(".tab.active")).toHaveClass(/dirty/);
  await page.evaluate(
    ([data]) => {
      const backend = window.__tote.backend;
      backend.data.files["/x/a.ts"] = data;
      backend.outside({ kind: "external", path: "/x/a.ts", state: "modified" });
    },
    [fakeFile(VIDEO)] as const,
  );
  const banner = page.locator(".banner");
  await banner.getByRole("button", { name: "파일 버전 사용" }).click();
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
  await expect(banner).toBeHidden();
});

test("a .txt that is not UTF-8 says so at once, without 텍스트로 열기", async ({ page }) => {
  await start(page, {
    files: { "/x/latin1.txt": fakeFile(new Uint8Array([0x63, 0x61, 0x66, 0xe9])) },
    picks: ["/x/latin1.txt"],
  });
  await menu(page, "open-file");
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
  await expect(page.getByRole("button", { name: "텍스트로 열기" })).toHaveCount(0);
});

test("files sent by a tote command open in tabs", async ({ page }) => {
  await start(page, { files: { "/x/a.sh": fakeFile("a") } });
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    backend.data.pending = [{ kind: "external", path: "/x/a.sh" }];
    backend.poke();
  });
  await expect(page.locator(".tab.active .tab-title")).toHaveText("a.sh");
});

test("a non-text file with a viewer opens it; 텍스트로 열기 falls back to the editor path", async ({
  page,
}) => {
  await start(page, {
    files: {
      "/x/사진.png": fakeFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
      // The NUL keeps it binary when read as text.
      "/x/doc.pdf": fakeFile(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00])),
    },
    picks: ["/x/사진.png"],
  });
  await menu(page, "open-file");
  await expect(page.locator("iframe.viewer-frame")).toHaveCount(1);
  // The bundled media viewer opens it and captions it with the file name.
  await expect(page.frameLocator("iframe.viewer-frame").locator(".media-caption")).toContainText(
    "사진.png",
  );
  await expect(page.locator(".editor-placeholder")).toBeHidden();
  // `pickFiles` hands over every pick at once, so the second file is picked on its own.
  await page.evaluate(() => {
    window.__tote.backend.data.picks = ["/x/doc.pdf"];
  });
  await menu(page, "open-file");
  // PDF has no bundled viewer: the placeholder stays, with the text fallback.
  await expect(page.locator(".editor-placeholder p")).toHaveText("미리 볼 수 없는 파일입니다");
  await page.getByRole("button", { name: "텍스트로 열기" }).click();
  await expect(page.locator(".editor-placeholder p")).toHaveText("텍스트로 열 수 없는 파일입니다");
  // Leaving the image tab takes its viewer down with its token; coming back brings a new one.
  await page.locator(".tab", { hasText: "사진.png" }).click();
  await expect(page.locator("iframe.viewer-frame")).toHaveCount(1);
  await page.locator(".tab", { hasText: "doc.pdf" }).click();
  await expect(page.locator("iframe.viewer-frame")).toHaveCount(0);
  expect(await page.evaluate(() => window.__tote.backend.data.tokens)).toEqual({});
});

const FILE = fakeFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
const testViewer = (url: string) => ({
  info: {
    extension: "test",
    id: "test",
    kind: "primary" as const,
    extensions: ["pdf"],
    entry: "viewer.html",
  },
  url,
});

test("a viewer that fails in the app leaves 미리 볼 수 없는 파일입니다 and 텍스트로 열기, and its token goes", async ({
  page,
}) => {
  await start(page, {
    files: { "/x/사진.pdf": FILE },
    picks: ["/x/사진.pdf"],
    extraViewers: [testViewer("/tests/e2e/pages/viewers/failing.html")],
  });
  await menu(page, "open-file");
  await expect(page.locator(".editor-placeholder p")).toHaveText("미리 볼 수 없는 파일입니다");
  await expect(page.getByRole("button", { name: "텍스트로 열기" })).toBeVisible();
  await expect(page.locator("iframe.viewer-frame")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__tote.backend.data.tokens)).toEqual({});
});

test("a resolveRelative answered after its view closed leaves no token, even for the tab's next view", async ({
  page,
}) => {
  await start(page, {
    files: { "/x/사진.pdf": FILE, "/x/pic.pdf": FILE, "/x/a.txt": fakeFile("text") },
    picks: ["/x/a.txt"],
    extraViewers: [testViewer("/tests/e2e/pages/viewers/ok.html?rel=pic.pdf")],
  });
  await menu(page, "open-file");
  // Every resolveRelative answers a second late.
  await page.evaluate(() => {
    const backend = window.__tote.backend;
    const resolve = backend.resolveRelative.bind(backend);
    const counter = window as unknown as { resolveCalls: number; resolveDone: number };
    counter.resolveCalls = 0;
    counter.resolveDone = 0;
    backend.resolveRelative = async (...args) => {
      counter.resolveCalls++;
      await new Promise((done) => setTimeout(done, 1000));
      try {
        return await resolve(...args);
      } finally {
        counter.resolveDone++;
      }
    };
    backend.data.picks = ["/x/사진.pdf"];
  });
  const calls = () =>
    page.evaluate(() => (window as unknown as { resolveCalls: number }).resolveCalls);
  await menu(page, "open-file");
  await expect.poll(calls).toBe(1);
  // Away and back while the first view's answer is still on its way.
  await page.locator(".tab", { hasText: "a.txt" }).click();
  await page.locator(".tab", { hasText: "사진.pdf" }).click();
  await expect.poll(calls).toBe(2);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { resolveDone: number }).resolveDone))
    .toBe(2);
  // Both answers are in, and the controller has had its turn after the later one.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
  // Only the open view holds tokens: its file and its pic.pdf.
  expect(
    await page.evaluate(() =>
      Object.values(window.__tote.backend.data.tokens).map((urls) => urls.length),
    ),
  ).toEqual([2]);
  await page.locator(".tab", { hasText: "a.txt" }).click();
  await expect.poll(() => page.evaluate(() => window.__tote.backend.data.tokens)).toEqual({});
});

test("a draft whose file changed on disk opens with the conflict banner", async ({ page }) => {
  await start(page, {
    files: { "/x/a.sh": fakeFile("v1") },
    drafts: { "/x/a.sh": { base: fakeFile("v0"), data: fakeFile("mine") } },
    picks: ["/x/a.sh"],
  });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toHaveText("mine");
  const banner = page.locator(".banner");
  await expect(banner.locator(".banner-text")).toHaveText(
    "다른 앱에서 이 파일을 변경했습니다. 사용할 버전을 선택하세요.",
  );
  await expect(page.locator(".tab.active")).toHaveClass(/dirty/);
  await banner.getByRole("button", { name: "파일 버전 사용" }).click();
  await expect(page.locator(".cm-content")).toHaveText("v1");
  await expect(banner).toBeHidden();
  await expect(page.locator(".tab.active")).not.toHaveClass(/dirty/);
  expect(await page.evaluate(() => window.__tote.backend.data.drafts)).toEqual({});
});

test("내 변경 사항 사용 picked for a restored draft does not cover a change made after it", async ({
  page,
}) => {
  await start(page, {
    files: { "/x/a.sh": fakeFile("v1") },
    drafts: { "/x/a.sh": { base: fakeFile("v0"), data: fakeFile("mine") } },
    picks: ["/x/a.sh"],
  });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toHaveText("mine");
  const banner = page.locator(".banner");
  await banner.getByRole("button", { name: "내 변경 사항 사용" }).click();
  await expect(banner).toBeHidden();
  await expect(page.locator(".tab.active")).toHaveClass(/dirty/);
  // Written again elsewhere, the watcher silent: this is not the version the choice was about.
  await page.evaluate(
    ([data]) => {
      window.__tote.backend.data.files["/x/a.sh"] = data;
    },
    [fakeFile("v2")] as const,
  );
  await menu(page, "save");
  await expect(banner.locator(".banner-text")).toHaveText(
    "다른 앱에서 이 파일을 변경했습니다. 사용할 버전을 선택하세요.",
  );
  expect(await page.evaluate(() => window.__tote.backend.fileText("/x/a.sh"))).toBe("v2");
  await expect(page.locator(".cm-content")).toHaveText("mine");
});

test("⌘S over another app's text the watcher has not reported asks instead of writing", async ({
  page,
}) => {
  await start(page, { files: { "/x/a.sh": fakeFile("v1") }, picks: ["/x/a.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toHaveText("v1");
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.insertText(" mine");
  await expect(page.locator(".tab.active")).toHaveClass(/dirty/);
  // Written elsewhere, the watcher silent.
  await page.evaluate(
    ([data]) => {
      window.__tote.backend.data.files["/x/a.sh"] = data;
    },
    [fakeFile("v2")] as const,
  );
  await menu(page, "save");
  const banner = page.locator(".banner");
  await expect(banner.locator(".banner-text")).toHaveText(
    "다른 앱에서 이 파일을 변경했습니다. 사용할 버전을 선택하세요.",
  );
  expect(await page.evaluate(() => window.__tote.backend.fileText("/x/a.sh"))).toBe("v2");
  await expect(page.locator(".cm-content")).toHaveText("v1 mine");
  await expect(page.locator(".tab.active")).toHaveClass(/dirty/);
  await expect(page.locator(".status-message")).not.toHaveClass(/error/);
  await banner.getByRole("button", { name: "내 변경 사항 사용" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.fileText("/x/a.sh")))
    .toBe("v1 mine");
  await expect(banner).toBeHidden();
  await expect(page.locator(".tab.active")).not.toHaveClass(/dirty/);
});

test("an external file edited elsewhere while clean is reread", async ({ page }) => {
  await start(page, { files: { "/x/a.sh": fakeFile("v1") }, picks: ["/x/a.sh"] });
  await menu(page, "open-file");
  await expect(page.locator(".cm-content")).toHaveText("v1");
  // The tab asked to be told about the file.
  await expect
    .poll(() => page.evaluate(() => window.__tote.backend.data.watched))
    .toEqual({ "/x/a.sh": 1 });
  await page.evaluate(
    ([data]) => {
      const backend = window.__tote.backend;
      backend.data.files["/x/a.sh"] = data;
      backend.outside({ kind: "external", path: "/x/a.sh", state: "modified" });
    },
    [fakeFile("v2")] as const,
  );
  await expect(page.locator(".cm-content")).toHaveText("v2");
  await expect(page.locator(".banner")).toBeHidden();
  await expect(page.locator(".tab.active")).not.toHaveClass(/dirty/);
  await menu(page, "close-tab");
  await expect(page.locator(".tab")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__tote.backend.data.watched)).toEqual({});
});
