import { describe, expect, it, vi } from "vitest";

import {
  defaultFakeData,
  FAKE_LABEL,
  FAKE_STORAGE_KEY,
  FakeBackend,
  fakeFile,
  fakeMemo,
  memoryStorage,
} from "./fake";
import { DEFAULT_EDITOR_SETTINGS, type BackendError, type TabRef } from "./types";

describe("FakeBackend settings", () => {
  it("hands out a copy, so a caller's edit is not a save", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    const copy = await backend.settings();
    copy.theme.mode = "dark";
    copy.extensions.disabled.push("z");
    expect((await backend.settings()).theme.mode).toBe("auto");
    expect((await backend.settings()).extensions.disabled).toEqual([]);
  });

  it("takes a theme as the mode's patch and refuses one of the wrong shape, as Rust does", async () => {
    const data = defaultFakeData();
    (data.settings.theme as { mode: unknown }).mode = { extension: "a" };
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    // A seed is the file: a wrong shape there reads as auto.
    expect((await backend.settings()).theme.mode).toBe("auto");
    const night = { extension: "someone.night", label: "Night" };
    await backend.patchSettings({ themeMode: night });
    expect((await backend.settings()).theme.mode).toEqual(night);
    for (const bad of [{ extension: "a" }, { extension: "a", label: 3 }, "dim", []]) {
      await expect(
        backend.patchSettings({ themeMode: bad as never, sidebarPreview: false }),
      ).rejects.toMatchObject({ code: "bad-request" });
    }
    // Refused whole: the other field in it stays as it was.
    expect((await backend.settings()).sidebar.preview).toBe(true);
    expect((await backend.settings()).theme.mode).toEqual(night);
    // `null` is no change, as Rust's `Option` reads it.
    await backend.patchSettings({ themeMode: null as never });
    expect((await backend.settings()).theme.mode).toEqual(night);
  });

  it("keeps a bundled extension enabled even when its id is listed as disabled", async () => {
    const data = defaultFakeData();
    data.settings.extensions.disabled = ["tote.themes"];
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    const registry = await backend.extensionRegistry();
    const bundled = registry.extensions.filter((e) => e.source === "bundled");
    expect(bundled.length).toBeGreaterThan(0);
    expect(bundled.every((e) => e.enabled)).toBe(true);
  });
});

describe("FakeBackend write counts", () => {
  it("start from nothing in data stored before they were counted", async () => {
    const data: Partial<ReturnType<typeof defaultFakeData>> = {
      ...defaultFakeData(),
      memos: { a: fakeMemo("a.md", "a") },
    };
    delete data.memoWrites;
    delete data.layoutWrites;
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    await backend.readMemo("a");
    await backend.writeMemo("a", new TextEncoder().encode("b"));
    await backend.writeWindowLayout(JSON.stringify({ panes: [], focusedPane: 0 }));
    expect(backend.data.memoWrites).toEqual({ a: 1 });
    expect(Object.values(backend.data.layoutWrites)).toEqual([1]);
  });
});

describe("FakeBackend saves over another app's text", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const conflict = { code: "conflict" };

  it("refuses a memo save until the text is read or the person's is chosen, as write_memo does", async () => {
    const backend = new FakeBackend(
      memoryStorage(JSON.stringify({ ...defaultFakeData(), memos: { a: fakeMemo("a.md", "a") } })),
    );
    // Never read: a save of it is an edit of nothing.
    await expect(backend.writeMemo("a", bytes("blind"))).rejects.toMatchObject(conflict);
    await backend.readMemo("a");
    await backend.writeMemo("a", bytes("mine"));
    // Another app's write, the watcher silent.
    backend.data.memos.a.data = fakeFile("theirs");
    await expect(backend.writeMemo("a", bytes("mine!"))).rejects.toMatchObject(conflict);
    expect(backend.memoText("a")).toBe("theirs");
    expect(backend.data.memoWrites).toEqual({ a: 1 });
    // The very text about to be saved is nothing to lose.
    await backend.writeMemo("a", bytes("theirs"));
    backend.data.memos.a.data = fakeFile("theirs again");
    await backend.writeMemo("a", bytes("mine!"), true);
    expect(backend.memoText("a")).toBe("mine!");
    await backend.writeMemo("a", bytes("mine!!"));
    // A new memo and one back from the trash are held as they are.
    const fresh = await backend.createMemo();
    await backend.writeMemo(fresh.id, bytes("new"));
    await backend.trashMemo(fresh.id);
    await backend.restoreMemo(fresh.id);
    await backend.writeMemo(fresh.id, bytes("back"));
  });

  it("a refused save is not a failed one: the failure waits for a write that is tried", async () => {
    const seed = { ...defaultFakeData(), memos: { a: fakeMemo("a.md", "a") }, failWrites: 1 };
    const backend = new FakeBackend(memoryStorage(JSON.stringify(seed)));
    await backend.readMemo("a");
    backend.data.memos.a.data = fakeFile("theirs");
    await expect(backend.writeMemo("a", bytes("mine"))).rejects.toMatchObject(conflict);
    expect(backend.data.failWrites).toBe(1);
  });

  it("deleteMemo leaves a memo whose file holds text", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    const memo = await backend.createMemo();
    backend.data.memos[memo.id].data = fakeFile("theirs");
    expect(await backend.deleteMemo(memo.id)).toBe(false);
    expect(backend.memoText(memo.id)).toBe("theirs");
    backend.data.memos[memo.id].data = fakeFile(" \n\t");
    expect(await backend.deleteMemo(memo.id)).toBe(true);
    expect(backend.memoText(memo.id)).toBeNull();
  });

  it("refuses an external save over a file changed since it was opened, as ExternalFiles::save does", async () => {
    const seed = { ...defaultFakeData(), files: { "/x/a.sh": fakeFile("v1") } };
    const backend = new FakeBackend(memoryStorage(JSON.stringify(seed)));
    await backend.openExternal("/x/a.sh");
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    await expect(backend.saveExternal("/x/a.sh", bytes("mine"))).rejects.toMatchObject(conflict);
    expect(backend.fileText("/x/a.sh")).toBe("v2");
    await backend.saveExternal("/x/a.sh", bytes("mine"), true);
    expect(backend.fileText("/x/a.sh")).toBe("mine");
    // 「내 변경 사항 사용」 for a draft: the file as it is then is the base, here and in the draft.
    await backend.keepExternalDraft("/x/a.sh", bytes("draft"));
    backend.data.files["/x/a.sh"] = fakeFile("v3");
    await backend.rebaseExternal("/x/a.sh");
    expect(backend.data.drafts["/x/a.sh"].base).toBe(fakeFile("v3"));
    await backend.saveExternal("/x/a.sh", bytes("draft"));
    expect(backend.fileText("/x/a.sh")).toBe("draft");
    // Gone: written again.
    delete backend.data.files["/x/a.sh"];
    await backend.saveExternal("/x/a.sh", bytes("back"));
    expect(backend.fileText("/x/a.sh")).toBe("back");
  });
});

describe("FakeBackend whileWritingLayout", () => {
  it("is kept for the switch's flush round, not used up by a write outside one", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    let ran = 0;
    backend.whileWritingLayout = () => ran++;
    await backend.writeWindowLayout(JSON.stringify({ panes: [], focusedPane: 0 }));
    expect(ran).toBe(0);
    expect(backend.whileWritingLayout).not.toBeNull();
  });
});

describe("FakeBackend tear-off during a switch", () => {
  it("refuses a tab while the switch round is open and until the window stays, as Rust does", async () => {
    const data = defaultFakeData();
    data.workspaces.push({
      name: "개인",
      path: "/fake/개인",
      open: false,
      windows: 0,
      missing: false,
    });
    data.otherWorkspaces = {
      "/fake/개인": {
        workspace: { ...data.workspace, id: "workspace-2", name: "개인", path: "/fake/개인" },
        memos: {},
        session: null,
      },
    };
    // The switch cannot open its target: the window stays, and the page does not reload.
    data.unopenable = ["/fake/개인"];
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    const ref: TabRef = { kind: "memo", id: "a" };
    const tearOff = () =>
      backend.tearOffTab(JSON.stringify({ kind: "memo", memoId: "a" }), ref).then(
        () => "moved",
        (error: BackendError) => error.code,
      );
    const inRound: string[] = [];
    backend.onFlush((id) => {
      void tearOff().then((code) => {
        inRound.push(code);
        return backend.flushDone(id);
      });
    });
    let release = () => {};
    backend.switchGate = new Promise((resolve) => (release = resolve));
    const switched = backend.switchWorkspace("/fake/개인");
    await vi.waitFor(() => expect(inRound).toEqual(["window-busy"]));
    // Answered, the switch waits before it swaps the workspace: the native side's `in_switch`.
    await vi.waitFor(() => expect(backend.data.flushed).toHaveLength(1));
    expect(await tearOff()).toBe("window-busy");
    release();
    expect(await switched).toBe("switching");
    // Stayed: the tab is the backend's to refuse for its own reasons now (it holds no place here).
    expect(await tearOff()).toBe("io");
  });
});

describe("FakeBackend editor settings", () => {
  it("starts with line numbers on, the default size and no font of its own", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    expect((await backend.settings()).editor).toEqual({
      lineNumbers: true,
      fontSize: 14,
      fontFamily: "",
      wrap: true,
      indent: "spaces-2",
      charCount: false,
      foldGutter: true,
    });
  });

  it("reads a seed from before the editor basics with their defaults, as Rust does", async () => {
    const data = defaultFakeData();
    data.settings.editor = { lineNumbers: false, fontSize: 16, fontFamily: "" } as never;
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    expect((await backend.settings()).editor).toMatchObject({
      lineNumbers: false,
      wrap: true,
      indent: "spaces-2",
      charCount: false,
      foldGutter: true,
    });
  });

  it("sets the editor basics and refuses an indent Rust has no variant for", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    await backend.patchSettings({
      editorWrap: false,
      editorIndent: "tab",
      editorCharCount: true,
      editorFoldGutter: false,
    });
    expect((await backend.settings()).editor).toMatchObject({
      wrap: false,
      indent: "tab",
      charCount: true,
      foldGutter: false,
    });
    await expect(backend.patchSettings({ editorIndent: "tabs" as never })).rejects.toMatchObject({
      code: "bad-request",
    });
    expect((await backend.settings()).editor.indent).toBe("tab");
  });

  it("clamps the font size to 11–24 like the Rust side and rounds a fraction", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    await backend.patchSettings({ editorFontSize: 30 });
    expect((await backend.settings()).editor.fontSize).toBe(24);
    await backend.patchSettings({ editorFontSize: 3 });
    expect((await backend.settings()).editor.fontSize).toBe(11);
    await backend.patchSettings({ editorFontSize: 16.6 });
    expect((await backend.settings()).editor.fontSize).toBe(17);
  });

  it("keeps what a patch leaves out", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    await backend.patchSettings({ editorLineNumbers: false, editorFontFamily: "Menlo" });
    await backend.patchSettings({ editorFontSize: 18 });
    expect((await backend.settings()).editor).toEqual({
      ...DEFAULT_EDITOR_SETTINGS,
      lineNumbers: false,
      fontSize: 18,
      fontFamily: "Menlo",
    });
  });
});

describe("FakeBackend shortcuts", () => {
  it("answers the table with the saved shortcuts as the current ones", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    const before = await backend.shortcutTable();
    expect(before.commands.find((c) => c.id === "new-memo")?.current).toBe("CmdOrCtrl+N");
    expect(before.fixed.slice(0, 2)).toEqual([
      { name: "설정…", accelerator: "CmdOrCtrl+," },
      { name: "Tote Notes 종료", accelerator: "CmdOrCtrl+Q" },
    ]);

    await backend.patchSettings({
      shortcuts: { "new-memo": "CmdOrCtrl+Shift+M", rename: "CmdOrCtrl+K" },
    });
    const after = await backend.shortcutTable();
    const current = (id: string) => after.commands.find((c) => c.id === id)?.current;
    expect(current("new-memo")).toBe("CmdOrCtrl+Shift+M");
    expect(current("rename")).toBe("CmdOrCtrl+K");
    expect(current("save")).toBe("CmdOrCtrl+S");
    expect(after.commands.find((c) => c.id === "new-memo")?.default).toBe("CmdOrCtrl+N");
    expect((await backend.settings()).shortcuts).toEqual({
      "new-memo": "CmdOrCtrl+Shift+M",
      rename: "CmdOrCtrl+K",
    });

    // The whole map is replaced: what is left out goes back to its default.
    await backend.patchSettings({ shortcuts: {} });
    expect((await backend.shortcutTable()).commands.find((c) => c.id === "new-memo")?.current).toBe(
      "CmdOrCtrl+N",
    );
    expect((await backend.settings()).shortcuts).toBeUndefined();
  });

  // The rules of `shortcuts::validate` in src-tauri/src/shortcuts.rs, refused as Rust refuses
  // them (`InvalidInput` is "bad-request"), the whole patch with them.
  it("refuses a shortcut map Rust would refuse and saves nothing of the patch", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    // Rust names the first refused id in sorted order.
    const cases: [Record<string, string | null>, string][] = [
      [{ nope: "CmdOrCtrl+K" }, "nope"],
      [{ settings: "CmdOrCtrl+K" }, "settings"],
      [{ save: "Cmd+++" }, "save"],
      [{ rename: "K" }, "rename"],
      [{ rename: "Shift+K" }, "rename"],
      [{ rename: "Shift+F5" }, "rename"],
      [{ rename: "CmdOrCtrl+C" }, "rename"],
      [{ rename: "CmdOrCtrl+N" }, "rename"],
      [{ "close-window": "CmdOrCtrl+Shift+]" }, "close-window"],
      // ⌘Q is fixed, and so is the item it belongs to: no id for it to be saved under.
      [{ quit: "CmdOrCtrl+Shift+Q" }, "quit"],
      [{ quit: null }, "quit"],
      [{ rename: "CmdOrCtrl+Q" }, "rename"],
      [{ "open-file": "CmdOrCtrl+Shift+M", "new-memo": "CmdOrCtrl+Shift+M" }, "open-file"],
      [{ save: "CmdOrCtrl+C", rename: "CmdOrCtrl+S" }, "rename"],
    ];
    for (const [shortcuts, name] of cases) {
      const refused = backend.patchSettings({ shortcuts, editorFontSize: 20 });
      await expect(refused, JSON.stringify(shortcuts)).rejects.toMatchObject({
        code: "bad-request",
        message: `단축키를 저장할 수 없습니다: ${name}`,
      });
      expect((await backend.settings()).shortcuts).toBeUndefined();
      expect((await backend.settings()).editor.fontSize).toBe(14);
    }
    expect(backend.data.settings.shortcuts).toBeUndefined();
  });

  it("takes a map whose every entry stands", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    const shortcuts = { "new-memo": null, rename: "Cmd+N", save: "F5", "close-window": "Alt+F5" };
    await backend.patchSettings({ shortcuts });
    expect((await backend.settings()).shortcuts).toEqual(shortcuts);
    const current = (await backend.shortcutTable()).commands.find((c) => c.id === "rename");
    expect(current?.current).toBe("Cmd+N");
  });

  it("keeps a saved ⇧⌘P and starts 미리보기 전환 with no key, as Rust does", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    const shortcuts = { "close-window": "CmdOrCtrl+Shift+P" };
    await backend.patchSettings({ shortcuts });
    expect((await backend.settings()).shortcuts).toEqual(shortcuts);
    const { commands } = await backend.shortcutTable();
    expect(commands.find((c) => c.id === "close-window")?.current).toBe("CmdOrCtrl+Shift+P");
    const preview = commands.find((c) => c.id === "toggle-preview");
    expect(preview?.current).toBeNull();
    expect(preview?.yielded).toBe(true);
  });

  it("drops a bad saved entry on read and keeps the rest, as Rust does", async () => {
    const data = defaultFakeData();
    data.settings.shortcuts = {
      "new-memo": "CmdOrCtrl+Shift+M",
      nope: "CmdOrCtrl+K",
      rename: "CmdOrCtrl+C",
      "open-file": "CmdOrCtrl+Shift+M",
      "close-tab": null,
    };
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    expect((await backend.settings()).shortcuts).toEqual({
      "new-memo": "CmdOrCtrl+Shift+M",
      "close-tab": null,
    });
    const current = (id: string) =>
      backend.shortcutTable().then((t) => t.commands.find((c) => c.id === id)?.current);
    expect(await current("open-file")).toBe("CmdOrCtrl+O");
    expect(await current("rename")).toBeNull();
    expect(await current("close-tab")).toBeNull();
  });

  it("refuses a patch made from a map that is no longer the saved one, whole", async () => {
    const data = defaultFakeData();
    data.settings.shortcuts = { save: "CmdOrCtrl+Shift+S", rename: null };
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    const stale = backend.patchSettings({
      editorFontSize: 20,
      shortcuts: { rename: null },
      shortcutsExpected: {},
    });
    await expect(stale).rejects.toMatchObject({
      code: "bad-request",
      message: "shortcuts changed",
    });
    expect((await backend.settings()).shortcuts).toEqual({
      save: "CmdOrCtrl+Shift+S",
      rename: null,
    });
    expect((await backend.settings()).editor.fontSize).not.toBe(20);

    // The same entries in another order, `null` included, are the saved map.
    await backend.patchSettings({
      shortcuts: {},
      shortcutsExpected: { rename: null, save: "CmdOrCtrl+Shift+S" },
    });
    expect((await backend.settings()).shortcuts).toBeUndefined();
  });

  it("does not count an entry equal to its default as a change of the saved map", async () => {
    const data = defaultFakeData();
    data.settings.shortcuts = {
      save: "CmdOrCtrl+S",
      rename: null,
      "new-memo": "CmdOrCtrl+Shift+M",
    };
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    await backend.patchSettings({
      shortcuts: { "close-tab": null },
      shortcutsExpected: { "new-memo": "CmdOrCtrl+Shift+M" },
    });
    expect((await backend.settings()).shortcuts).toEqual({ "close-tab": null });
  });

  it("keeps whether the shortcuts are off and every ask", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    expect(backend.data.shortcutsSuspended).toBeUndefined();
    await backend.suspendShortcuts(true);
    expect(backend.data.shortcutsSuspended).toBe(true);
    await backend.suspendShortcuts(false);
    expect(backend.data.shortcutsSuspended).toBe(false);
    expect(backend.data.suspendShortcutCalls).toEqual([true, false]);
  });
});

describe("FakeBackend window start", () => {
  const sessionWith = (sidebarCollapsed: unknown, sidebarWidth?: unknown) =>
    JSON.stringify({
      version: 2,
      windows: [{ panes: [], focusedPane: 0, sidebarCollapsed, sidebarWidth }],
    });

  it("is not macOS and expanded by default", () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    expect(backend.windowStart()).toEqual({
      label: FAKE_LABEL,
      macTitlebar: false,
      sidebarCollapsed: false,
      sidebarWidth: 240,
    });
  });

  it("takes the sidebar's width from the window's saved layout, 240 for one out of range", () => {
    const backendWith = (width: unknown) =>
      new FakeBackend(
        memoryStorage(JSON.stringify({ ...defaultFakeData(), session: sessionWith(false, width) })),
      );
    expect(backendWith(320).windowStart().sidebarWidth).toBe(320);
    expect(backendWith(500).windowStart().sidebarWidth).toBe(240);
    expect(backendWith("320").windowStart().sidebarWidth).toBe(240);
  });

  it("takes macOS from the seed and the sidebar from the window's saved layout", () => {
    const data = { ...defaultFakeData(), macTitlebar: true, session: sessionWith(true) };
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    expect(backend.windowStart()).toMatchObject({ macTitlebar: true, sidebarCollapsed: true });
    const text = { ...data, session: sessionWith("true") };
    const other = new FakeBackend(memoryStorage(JSON.stringify(text)));
    expect(other.windowStart().sidebarCollapsed).toBe(false);
  });

  it("reads the sidebar from the layout the hub holds for its window", () => {
    // The hub's layout alone: the session file is empty, so only the hub branch can know it.
    const layout = { panes: [], focusedPane: 0, sidebarCollapsed: true, sidebarWidth: 300 };
    const data = {
      ...defaultFakeData(),
      hub: { windows: [{ label: "ws-1", layout }], labels: 1, focused: null },
    };
    const store = new Map([[FAKE_STORAGE_KEY, JSON.stringify(data)]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    try {
      expect(FakeBackend.fromHub("ws-1").windowStart()).toMatchObject({
        label: "ws-1",
        sidebarCollapsed: true,
        sidebarWidth: 300,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("counts drags and zooms", async () => {
    const backend = new FakeBackend(memoryStorage(JSON.stringify(defaultFakeData())));
    await backend.startWindowDrag();
    await backend.startWindowDrag();
    await backend.toggleWindowZoom();
    await backend.toggleWindowZoom();
    expect(backend.data.windowDrags).toBe(2);
    expect(backend.data.windowZooms).toBe(2);
  });
});

describe("FakeBackend trash", () => {
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const seeded = () => {
    const data = defaultFakeData();
    data.memos = {
      a: { ...fakeMemo("회의록.md", "회의"), pinned: true, language: "markdown" },
      b: fakeMemo("b.md", "비"),
      c: fakeMemo("untitled.md", "자동", { autoTitle: true }),
    };
    return new FakeBackend(memoryStorage(JSON.stringify(data)));
  };

  it("fake trash moves, lists newest first, restores with a free name, purges and empties", async () => {
    const backend = seeded();
    const moved = await backend.trashMemo("a");
    expect(moved).toMatchObject({
      kind: "trashed",
      item: { id: "a", file: "회의록.md", pinned: true, language: "markdown", autoTitle: false },
    });
    await backend.trashMemo("b");
    expect((await backend.listMemos()).map((m) => m.id)).toEqual(["c"]);
    const listed = await backend.listTrash();
    expect(listed.map((item) => item.id)).toEqual(["b", "a"]);
    expect(listed[0].deletedMs).toBeGreaterThan(listed[1].deletedMs);
    expect(listed[1]).toMatchObject({ file: "회의록.md", kind: "text" });
    expect(text(await backend.readTrashed("a"))).toBe("회의");

    // The old name is taken meanwhile: the restored memo takes the next free one.
    await backend.importMemo("회의록.md", new TextEncoder().encode("새것"));
    const restored = await backend.restoreMemo("a");
    expect(restored).toMatchObject({
      id: "a",
      file: "회의록 2.md",
      pinned: true,
      language: "markdown",
      autoTitle: false,
    });
    expect(backend.memoTextByFile("회의록.md")).toBe("새것");
    expect(backend.memoText("a")).toBe("회의");
    expect((await backend.listTrash()).map((item) => item.id)).toEqual(["b"]);
    await expect(backend.restoreMemo("a")).rejects.toMatchObject({ code: "unknown-memo" });

    await backend.trashMemo("c");
    await backend.purgeTrashed("b");
    expect((await backend.listTrash()).map((item) => item.id)).toEqual(["c"]);
    await expect(backend.purgeTrashed("b")).rejects.toMatchObject({ code: "unknown-memo" });
    await backend.trashMemo("a");
    expect(await backend.emptyTrash()).toBe(2);
    expect(await backend.listTrash()).toEqual([]);
    expect(await backend.emptyTrash()).toBe(0);
    await expect(backend.trashMemo("zz")).rejects.toMatchObject({ code: "unknown-memo" });
  });

  it("restores an auto-titled memo with its auto title, a number added", async () => {
    const backend = seeded();
    await backend.trashMemo("c");
    await backend.createMemo();
    expect(await backend.restoreMemo("c")).toMatchObject({
      file: "untitled 2.md",
      autoTitle: true,
    });
  });

  it("leaves a memo another window holds where it is and asks that window", async () => {
    const backend = seeded();
    backend.data.places = { "memo:a": "ws-2" };
    expect(await backend.trashMemo("a")).toEqual({ kind: "elsewhere" });
    expect(backend.data.memos.a).toBeDefined();
    expect(backend.data.trash ?? {}).toEqual({});
    expect(backend.data.trashRequests).toEqual([{ label: "ws-2", id: "a" }]);
  });

  it("moves a memo this window holds and lets its place go", async () => {
    const backend = seeded();
    backend.data.places = { "memo:a": FAKE_LABEL };
    expect((await backend.trashMemo("a")).kind).toBe("trashed");
    expect(backend.data.places).toEqual({});
  });

  it("hands what the native side would tell the page to its listeners", () => {
    const backend = seeded();
    const heard: string[] = [];
    backend.onTrashChanged(() => heard.push("trash"));
    backend.onTrashRequest((id) => heard.push(`request ${id}`));
    backend.trashChanged();
    backend.trashRequest("a");
    expect(heard).toEqual(["trash", "request a"]);
  });

  it("keeps the trash's days as Rust does: 60 by default, 1–3650, nothing or null for off", async () => {
    const backend = seeded();
    expect((await backend.settings()).trash).toEqual({ retentionDays: 60 });
    const after = async (days: number | null) => {
      await backend.patchSettings({ trashRetentionDays: days });
      return (await backend.settings()).trash.retentionDays;
    };
    expect(await after(29.6)).toBe(30);
    expect(await after(5000)).toBe(3650);
    expect(await after(0)).toBeNull();
    expect(await after(7)).toBe(7);
    expect(await after(null)).toBeNull();
    // A seed from before the setting reads as the default.
    const old = defaultFakeData() as Partial<ReturnType<typeof defaultFakeData>>;
    delete (old.settings as Partial<ReturnType<typeof defaultFakeData>["settings"]>).trash;
    const reader = new FakeBackend(memoryStorage(JSON.stringify(old)));
    expect((await reader.settings()).trash).toEqual({ retentionDays: 60 });
  });
});

describe("FakeBackend listOpenExternals", () => {
  it("lists the external files every window holds, by path, as Places::externals", async () => {
    const data = defaultFakeData();
    data.places = {
      "external:/x/b.sh": "ws-2",
      "memo:m": FAKE_LABEL,
      "external:/x/a.sh": FAKE_LABEL,
    };
    const backend = new FakeBackend(memoryStorage(JSON.stringify(data)));
    expect(await backend.listOpenExternals()).toEqual(["/x/a.sh", "/x/b.sh"]);
  });
});
