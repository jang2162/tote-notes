import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TauriBackend } from "./tauri";
import { BackendError, MENU_SEPARATOR } from "./types";

// Only invoke is under test; the window, webview and dialog modules reach the native side, so
// they are stubbed.
const { invoke, Channel } = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class {
    constructor(readonly onmessage: (message: unknown) => void) {}
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel }));
const onDragDropEvent = vi.fn(async (_handler: (event: { payload: unknown }) => void) => () => {});
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent }) }));
const startDragging = vi.fn();
const toggleMaximize = vi.fn();
const isFullscreen = vi.fn();
const onResized = vi.fn(async (_handler: () => void) => () => {});
const listen = vi.fn(async (_event: string, _handler: (event: { payload: unknown }) => void) => {
  return () => {};
});
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    label: "ws-9",
    startDragging,
    toggleMaximize,
    isFullscreen,
    onResized,
    listen,
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

// The command table of src-tauri/src/app/commands.rs. A renamed command or argument key fails
// only at runtime inside the app, so the names are pinned here.
describe("TauriBackend", () => {
  const backend = new TauriBackend();

  beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue(new ArrayBuffer(0));
  });

  it("calls each command with the argument names commands.rs takes", async () => {
    const calls: [() => Promise<unknown>, string, Record<string, unknown> | undefined][] = [
      [() => backend.workspaceInfo(), "workspace_info", undefined],
      [() => backend.listMemos(), "list_memos", undefined],
      [() => backend.createMemo(), "create_memo", undefined],
      [() => backend.readMemo("m"), "read_memo", { id: "m" }],
      [() => backend.readTrashed("m"), "read_trashed", { id: "m" }],
      [() => backend.retitleMemo("m", "제목"), "retitle_memo", { id: "m", stem: "제목" }],
      [() => backend.renameMemo("m", "a.md"), "rename_memo", { id: "m", file: "a.md" }],
      [() => backend.setMemoPinned("m", true), "set_memo_pinned", { id: "m", pinned: true }],
      [() => backend.memoViewed("m"), "memo_viewed", { id: "m" }],
      [
        () => backend.findInMemos(["가", "가".normalize("NFD")], 3),
        "find_in_memos",
        { queries: ["가", "가".normalize("NFD")], requestId: 3 },
      ],
      [
        () => backend.setMemoLanguage("m", "python", "py"),
        "set_memo_language",
        { id: "m", language: "python", ext: "py", detected: false },
      ],
      [() => backend.deleteMemo("m"), "delete_memo", { id: "m" }],
      [() => backend.trashMemo("m"), "trash_memo", { id: "m" }],
      [() => backend.listTrash(), "list_trash", undefined],
      [() => backend.restoreMemo("m"), "restore_memo", { id: "m" }],
      [() => backend.purgeTrashed("m"), "purge_trashed", { id: "m" }],
      [() => backend.emptyTrash(), "empty_trash", undefined],
      [() => backend.importFile("/a.sh"), "import_file", { path: "/a.sh" }],
      [() => backend.importImage("/a b.png"), "import_image", { path: "/a b.png" }],
      [() => backend.moveMemoTo("m", "/w/업무"), "move_memo_to", { id: "m", workspace: "/w/업무" }],
      [
        () => backend.revealInFinder({ kind: "memo", id: "m" }),
        "reveal_in_finder",
        // Rust's `FileTarget` reads this shape (`file_targets_read_as_the_page_sends_them`).
        { target: { kind: "memo", id: "m" } },
      ],
      [
        () => backend.copyFilePath({ kind: "trashed", id: "m" }),
        "copy_file_path",
        { target: { kind: "trashed", id: "m" } },
      ],
      [() => backend.readWindowLayout(), "read_window_layout", undefined],
      [() => backend.writeWindowLayout("{}"), "write_window_layout", { json: "{}" }],
      [() => backend.takePendingOpens(), "take_pending_opens", undefined],
      [
        () => backend.claimTabs([{ kind: "memo", id: "m" }], true),
        "claim_tabs",
        { tabs: [{ kind: "memo", id: "m" }], reveal: true },
      ],
      [
        () => backend.releaseTab({ kind: "external", path: "/a.sh" }),
        "release_tab",
        { tab: { kind: "external", path: "/a.sh" } },
      ],
      [() => backend.listOpenExternals(), "list_open_externals", undefined],
      [
        () => backend.tearOffTab("{}", { kind: "memo", id: "m" }),
        "tear_off_tab",
        { tab: "{}", tabRef: { kind: "memo", id: "m" }, at: null },
      ],
      [
        () => backend.tearOffTab("{}", { kind: "memo", id: "m" }, { x: -1500, y: 400 }),
        "tear_off_tab",
        { tab: "{}", tabRef: { kind: "memo", id: "m" }, at: { x: -1500, y: 400 } },
      ],
      [
        () => backend.showPopupMenu([{ id: "x", text: "엑스" }]),
        "show_popup_menu",
        { items: [{ id: "x", text: "엑스" }], at: null },
      ],
      [
        () => backend.showPopupMenu([{ id: "x", text: "엑스" }], { x: 12, y: 40.5 }),
        "show_popup_menu",
        // Rust's `MenuPoint` reads this shape (`a_menu_point_reads_as_a_logical_position`).
        { items: [{ id: "x", text: "엑스" }], at: { x: 12, y: 40.5 } },
      ],
      [
        () => backend.showPopupMenu([MENU_SEPARATOR]),
        "show_popup_menu",
        // Rust's `PopupMenuItem` reads this shape (`a_separator_item_reads_without_id_or_text`).
        { items: [{ id: "", text: "", separator: true }], at: null },
      ],
      [
        () => backend.showPopupMenu([{ id: "", text: "옮기기", items: [{ id: "a", text: "가" }] }]),
        "show_popup_menu",
        // Rust's `PopupMenuItem` reads this shape
        // (`a_popup_item_with_items_is_a_submenu_whose_items_answer_with_their_ids`).
        { items: [{ id: "", text: "옮기기", items: [{ id: "a", text: "가" }] }], at: null },
      ],
      [() => backend.openExternal("/a.sh"), "open_external", { path: "/a.sh" }],
      [() => backend.readExternal("/a.sh"), "read_external", { path: "/a.sh" }],
      [() => backend.readExternalDraft("/a.sh"), "read_external_draft", { path: "/a.sh" }],
      [() => backend.discardExternalDraft("/a.sh"), "discard_external_draft", { path: "/a.sh" }],
      [() => backend.rebaseExternal("/a.sh"), "rebase_external", { path: "/a.sh" }],
      [() => backend.listWorkspaces(), "list_workspaces", undefined],
      [
        () => backend.setWorkspaceOrder(["/w/업무", "/w/개인"], ["/w/개인"]),
        "set_workspace_order",
        { order: ["/w/업무", "/w/개인"], hidden: ["/w/개인"] },
      ],
      [() => backend.createWorkspace("업무"), "create_workspace", { name: "업무" }],
      [() => backend.switchWorkspace("/w/업무"), "switch_workspace", { path: "/w/업무" }],
      [
        () => backend.renameWorkspace("/w/업무", "회사"),
        "rename_workspace",
        { path: "/w/업무", name: "회사" },
      ],
      [() => backend.workspaceMemoCount("/w/업무"), "workspace_memo_count", { path: "/w/업무" }],
      [() => backend.trashWorkspace("/w/업무"), "trash_workspace", { path: "/w/업무" }],
      [
        () => backend.flushDone(3, "저장하지 못한 메모 1개"),
        "flush_done",
        { id: 3, blocked: "저장하지 못한 메모 1개" },
      ],
      [
        () => backend.flushWriting(3, "저장하지 못한 메모 1개"),
        "flush_writing",
        { id: 3, unwritten: "저장하지 못한 메모 1개" },
      ],
      [() => backend.closeWindow(), "close_window", undefined],
      [() => backend.extensionRegistry(), "extension_registry", undefined],
      [
        () => backend.installExtension("/x.vsix", true),
        "install_extension",
        { path: "/x.vsix", replace: true },
      ],
      [() => backend.removeExtension("p.x"), "remove_extension", { id: "p.x" }],
      [
        () => backend.setExtensionEnabled("p.x", false),
        "set_extension_enabled",
        { id: "p.x", enabled: false },
      ],
      [() => backend.settings(), "get_settings", undefined],
      [() => backend.shortcutTable(), "shortcut_table", undefined],
      [() => backend.globalShortcutTable(), "global_shortcut_table", undefined],
      [() => backend.suspendShortcuts(true), "suspend_shortcuts", { on: true }],
      [() => backend.runMenuCommand("close-tab"), "run_menu_command", { id: "close-tab" }],
      [() => backend.cliStatus(), "cli_status", undefined],
      [() => backend.installCli(), "install_cli", undefined],
      [
        () => backend.issueFileToken({ kind: "memo", id: "m" }, "o"),
        "issue_file_token",
        { source: { kind: "memo", id: "m" }, owner: "o" },
      ],
      [() => backend.revokeFileTokens("o"), "revoke_file_tokens", { owner: "o" }],
      [
        () => backend.scanText({ kind: "memo", id: "m" }),
        "scan_text",
        { source: { kind: "memo", id: "m" } },
      ],
      [
        () =>
          backend.searchText(
            { kind: "external", path: "/x" },
            { query: "q", caseSensitive: false, regex: false },
            10,
            3,
          ),
        "search_text",
        {
          source: { kind: "external", path: "/x" },
          query: { query: "q", caseSensitive: false, regex: false },
          fromLine: 10,
          requestId: 3,
        },
      ],
      [
        () => backend.resolveRelative({ kind: "external", path: "/x/a.md" }, "p.png", "o"),
        "resolve_relative",
        { source: { kind: "external", path: "/x/a.md" }, relative: "p.png", owner: "o" },
      ],
      [
        () =>
          backend.patchSettings({
            workspaceRoot: null,
            themeMode: "dark",
          }),
        "patch_settings",
        {
          patch: {
            workspaceRoot: null,
            themeMode: "dark",
          },
        },
      ],
      [
        () => backend.readExtensionFile("p.x", "t.json"),
        "read_extension_file",
        { extensionId: "p.x", path: "t.json" },
      ],
      [
        () => backend.openLink("https://example.com/a"),
        "open_link",
        { url: "https://example.com/a" },
      ],
    ];
    for (const [run, command, args] of calls) {
      invoke.mockClear();
      await run();
      expect(invoke).toHaveBeenCalledWith(command, args, undefined);
    }
  });

  it("hands the workspace search a channel that passes its events on", async () => {
    const events: unknown[] = [];
    const query = { query: "q", caseSensitive: true, regex: false };
    await backend.searchWorkspace(query, 4, (event) => events.push(event));
    const [command, args] = invoke.mock.lastCall!;
    expect(command).toBe("search_workspace");
    expect(args).toMatchObject({ query, requestId: 4 });
    const done = { kind: "done", filesSearched: 0, truncated: false, cancelled: false };
    args.onEvent.onmessage(done);
    expect(events).toEqual([done]);
    await backend.cancelWorkspaceSearch();
    expect(invoke).toHaveBeenLastCalledWith("cancel_workspace_search", undefined, undefined);
  });

  it("sends contents as raw bytes and names in percent-encoded headers", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    await backend.writeMemo("id 1", bytes);
    expect(invoke).toHaveBeenLastCalledWith("write_memo", bytes, {
      headers: { "x-memo-id": "id%201" },
    });
    await backend.importMemo("회의.md", bytes);
    expect(invoke).toHaveBeenLastCalledWith("import_memo", bytes, {
      headers: { "x-file-name": "%ED%9A%8C%EC%9D%98.md" },
    });
    await backend.duplicateMemo("id 1", bytes);
    expect(invoke).toHaveBeenLastCalledWith("duplicate_memo", bytes, {
      headers: { "x-memo-id": "id%201", "x-with-text": "1" },
    });
    await backend.saveImage("회의 이미지.png", bytes);
    expect(invoke).toHaveBeenLastCalledWith("save_image", bytes, {
      headers: { "x-file-name": "%ED%9A%8C%EC%9D%98%20%EC%9D%B4%EB%AF%B8%EC%A7%80.png" },
    });
    await backend.duplicateMemo("id 1");
    expect(invoke).toHaveBeenLastCalledWith("duplicate_memo", new Uint8Array(), {
      headers: { "x-memo-id": "id%201" },
    });
    await backend.keepExternalDraft("/a b/c.sh", bytes);
    expect(invoke).toHaveBeenLastCalledWith("keep_external_draft", bytes, {
      headers: { "x-path": "%2Fa%20b%2Fc.sh" },
    });
    await backend.saveExternal("/a b/c.sh", bytes);
    expect(invoke).toHaveBeenLastCalledWith("save_external", bytes, {
      headers: { "x-path": "%2Fa%20b%2Fc.sh" },
    });
  });

  it("marks a save that goes over whatever the file holds, and only that one", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    await backend.writeMemo("m", bytes, true);
    expect(invoke).toHaveBeenLastCalledWith("write_memo", bytes, {
      headers: { "x-memo-id": "m", "x-overwrite": "1" },
    });
    await backend.saveExternal("/a.sh", bytes, true);
    expect(invoke).toHaveBeenLastCalledWith("save_external", bytes, {
      headers: { "x-path": "%2Fa.sh", "x-overwrite": "1" },
    });
    await backend.writeMemo("m", bytes, false);
    expect(invoke).toHaveBeenLastCalledWith("write_memo", bytes, { headers: { "x-memo-id": "m" } });
  });

  it("keeps the code of a save refused over another app's text", async () => {
    invoke.mockRejectedValueOnce({ code: "conflict", message: "changed by another app" });
    await expect(backend.writeMemo("m", new Uint8Array())).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("turns a rejection into a BackendError that keeps the code", async () => {
    invoke.mockRejectedValueOnce({ code: "unknown-memo", message: "no memo with id m" });
    const error = await backend.readMemo("m").catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BackendError);
    expect(error).toMatchObject({ code: "unknown-memo", message: "no memo with id m" });
    invoke.mockRejectedValueOnce({ code: "from-a-newer-rust", message: "boom" });
    await expect(backend.listMemos()).rejects.toMatchObject({ code: "app", message: "boom" });
    invoke.mockRejectedValueOnce("the window is gone");
    await expect(backend.listMemos()).rejects.toMatchObject({ code: "app" });
  });

  // The codes commands.rs `install_update` and `restart_for_update` answer with: the dialog tells
  // 「받는 중」 and 「다른 창이 저장하는 중」 from a failure by them, and one folded into "app"
  // would read as a failure with 「다시 시도」.
  it("keeps the codes of the update commands", async () => {
    for (const code of ["no-update", "other-update", "installing", "update-failed"]) {
      invoke.mockRejectedValueOnce({ code, message: "m" });
      await expect(backend.installUpdate("0.2.0", () => {})).rejects.toMatchObject({ code });
    }
    for (const code of ["not-installed", "busy"]) {
      invoke.mockRejectedValueOnce({ code, message: "m" });
      await expect(backend.restartForUpdate()).rejects.toMatchObject({ code });
    }
  });

  it("names bundled viewer pages by the tote-ext scheme", () => {
    expect(backend.viewerUrl("tote.markdown-preview", "viewer.html")).toBe(
      "tote-ext://localhost/tote.markdown-preview/viewer.html",
    );
  });
});

describe("TauriBackend window start", () => {
  // The tests run in node, which has no `window`; the page's global is stubbed in.
  const page = (start?: unknown) => vi.stubGlobal("window", { __TOTE_WINDOW_START__: start });
  afterEach(() => vi.unstubAllGlobals());

  it("reads the values the native side put on the page", () => {
    page({ label: "ws-2", macTitlebar: true, sidebarCollapsed: true, sidebarWidth: 320 });
    expect(new TauriBackend().windowStart()).toEqual({
      label: "ws-2",
      macTitlebar: true,
      sidebarCollapsed: true,
      sidebarWidth: 320,
    });
  });

  it("reads anything else as an expanded window that is not macOS, named by its label", () => {
    const plain = { label: "ws-9", macTitlebar: false, sidebarCollapsed: false, sidebarWidth: 240 };
    page();
    expect(new TauriBackend().windowStart()).toEqual(plain);
    page({ macTitlebar: "yes", sidebarCollapsed: 1, label: 5, sidebarWidth: "320" });
    expect(new TauriBackend().windowStart()).toEqual(plain);
    page({ label: "ws-9", sidebarWidth: 100 });
    expect(new TauriBackend().windowStart()).toEqual(plain);
  });

  it("drags and zooms through the window", async () => {
    startDragging.mockClear();
    toggleMaximize.mockClear();
    const backend = new TauriBackend();
    await backend.startWindowDrag();
    await backend.toggleWindowZoom();
    expect(startDragging).toHaveBeenCalledTimes(1);
    expect(toggleMaximize).toHaveBeenCalledTimes(1);
  });
});

describe("TauriBackend full screen", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("tells the state as the page starts, then each change, from the latest ask only", async () => {
    const answers: ((fullscreen: boolean) => void)[] = [];
    isFullscreen.mockImplementation(() => new Promise<boolean>((resolve) => answers.push(resolve)));
    const told: boolean[] = [];
    new TauriBackend().onFullscreen((fullscreen) => told.push(fullscreen));
    const resized = onResized.mock.calls.at(-1)![0];
    answers[0](false);
    await settle();
    expect(told).toEqual([false]);

    resized();
    resized();
    answers[2](true);
    await settle();
    // The older ask's answer comes late: the window has moved on since.
    answers[1](false);
    await settle();
    expect(told).toEqual([false, true]);

    // A resize that changes nothing tells nothing.
    resized();
    answers[3](true);
    await settle();
    expect(told).toEqual([false, true]);
  });
});

// The events src-tauri/src/app/commands.rs sends about the trash (`trash_changed`, `trash_memo`).
describe("TauriBackend trash events", () => {
  it("hears the trash change and the request to trash a memo, with its id", () => {
    const backend = new TauriBackend();
    const heard: string[] = [];
    listen.mockClear();
    backend.onTrashChanged(() => heard.push("trash"));
    backend.onTrashRequest((id) => heard.push(`request ${id}`));
    expect(listen.mock.calls.map(([event]) => event)).toEqual([
      "tote://trash",
      "tote://trash-memo",
    ]);
    listen.mock.calls[0][1]({ payload: null });
    listen.mock.calls[1][1]({ payload: { id: "m" } });
    expect(heard).toEqual(["trash", "request m"]);
  });
});

// The event src-tauri/src/app/conveniences.rs sends to the window holding a memo another window
// moves (`move_memo_to`).
describe("TauriBackend move events", () => {
  it("hears the request to move a memo, with its id and the workspace", () => {
    const backend = new TauriBackend();
    const heard: string[] = [];
    listen.mockClear();
    backend.onMoveRequest((id, workspace) => heard.push(`${id} → ${workspace}`));
    expect(listen.mock.calls.map(([event]) => event)).toEqual(["tote://move-memo"]);
    listen.mock.calls[0][1]({ payload: { id: "m", workspace: "/w/업무" } });
    expect(heard).toEqual(["m → /w/업무"]);
  });
});

// Tauri's file drop (`onDragDropEvent`): wry takes Finder's drop in the native window, so the
// paths and where they were let go come only this way (image paste spec 「끌어 놓기의 길」).
describe("TauriBackend file drop", () => {
  it("hands over the paths of a drop with the place it was let go, and nothing of a hover", () => {
    const backend = new TauriBackend();
    const heard: unknown[] = [];
    onDragDropEvent.mockClear();
    backend.onFileDrop((paths, at) => heard.push({ paths, at }));
    const handler = onDragDropEvent.mock.calls[0][0];
    handler({ payload: { type: "over", position: { x: 1, y: 2 } } });
    handler({ payload: { type: "drop", paths: ["/a.png", "/b.sh"], position: { x: 30, y: 40 } } });
    expect(heard).toEqual([{ paths: ["/a.png", "/b.sh"], at: { x: 30, y: 40 } }]);
  });
});
