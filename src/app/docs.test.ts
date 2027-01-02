import { redo, undo } from "@codemirror/commands";
import { EditorState, type Transaction } from "@codemirror/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  defaultFakeData,
  FakeBackend,
  fakeFile,
  fakeMemo,
  fromBase64,
  memoryStorage,
  type FakeData,
} from "../backend/fake";
import fakeRegistry from "../backend/fake-registry.json";
import { BackendError, type ExtensionRegistry, type MemoInfo } from "../backend/types";
import { splitName } from "../core/names";
import { WriteScheduler } from "../core/scheduler";
import { undoHistory } from "../editor/history";
import {
  CONFLICT_TEXT,
  conflictKeptText,
  DELETED_TEXT,
  ExternalDoc,
  importExternal,
  LONG_LINE_LIMIT,
  MAX_EDITOR_BYTES,
  MEMO_SAVE_DELAY_MS,
  MemoDoc,
  RECOVERED_NOTICE,
  SAVE_RETRY_MS,
  type Change,
  type Doc,
  type DocHost,
} from "./docs";

const fakeLanguages = (fakeRegistry as ExtensionRegistry).languages;

function setup(seed: Partial<FakeData> = {}) {
  const backend = new FakeBackend(memoryStorage(JSON.stringify({ ...defaultFakeData(), ...seed })));
  const changes: Change[] = [];
  const listing: MemoInfo[] = [];
  const host: DocHost = {
    backend,
    writes: new WriteScheduler((_key, error) => {
      throw error;
    }),
    // A state no document has: these documents are never on show.
    viewOf: () => ({ state: EditorState.create(), dispatch: () => {} }),
    settle: async () => {},
    extensions: () => [undoHistory()],
    languageConfig: async () => ({}),
    languageOf: () => undefined,
    languages: () => fakeLanguages,
    changed: (_doc, change) => void changes.push(change),
    memoInfo: (id) => listing.find((memo) => memo.id === id),
    openMemo: () => {},
  };
  return { backend, host, changes, listing };
}

/** Types `insert` at `at` (default: the end) and moves the cursor behind it, as the editor would. */
function type(doc: Doc, insert: string, at?: number) {
  const start = doc.state!;
  const from = at ?? start.doc.length;
  const tr = start.update({
    changes: { from, insert },
    selection: { anchor: from + insert.length },
  });
  doc.update({ state: tr.state, startState: start, docChanged: true, selectionSet: true });
}

/** ⌘Z (or ⇧⌘Z) in `doc`'s editor; `false` when there is nothing to take back. */
function press(doc: Doc, step: typeof undo): boolean {
  const start = doc.state!;
  const dispatch = (tr: Transaction) =>
    doc.update({ state: tr.state, startState: start, docChanged: true, selectionSet: true });
  return step({ state: start, dispatch });
}

const textOf = (doc: Doc) => doc.state!.doc.toString();

/** Holds the next answer of `backend[read]` back, its bytes read already, until `release`. */
function slowRead(backend: FakeBackend, read: "readMemo" | "readExternal") {
  const real = backend[read].bind(backend);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  vi.spyOn(backend, read).mockImplementationOnce(async (of) => {
    const bytes = await real(of);
    await held;
    return bytes;
  });
  return release;
}

/** What ⌘Z, pressed until nothing is left, shows after each press. */
function undone(doc: Doc): string[] {
  const seen: string[] = [];
  while (press(doc, undo)) seen.push(textOf(doc));
  return seen;
}

const utf8 = (text: string) => new TextEncoder().encode(text);

/** What starts as a video does: bytes the backend refuses to read as text. */
const VIDEO = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("MemoDoc", () => {
  it("positionOf puts a search match in the text, clamped where the text has since got shorter", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("a.md", "첫 줄\n  둘째 foo") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    // Hangul is one UTF-16 unit a character, as the search counts it.
    expect(doc.positionOf(1, 5)).toBe("첫 줄\n  둘째 ".length);
    expect(doc.positionOf(0, 99)).toBe("첫 줄".length);
    expect(doc.positionOf(7, 0)).toBe(doc.state!.doc.length);
  });

  it("recovers under untitled.md when neither its own name nor untitled.<ext> can be made", async () => {
    // A file Finder named `a.b?` has the extension `b?`, which tote cannot write; the third
    // candidate is the only one left.
    const { backend, host } = setup({ memos: { a: fakeMemo("a.b?", "원래") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    delete backend.data.memos.a;
    type(doc, " 추가");
    await vi.runAllTimersAsync();
    expect(doc.info.file).toBe("untitled.md");
    expect(backend.memoText(doc.info.id)).toBe("원래 추가");
    expect(doc.notice).toBe(RECOVERED_NOTICE);
  });

  it("saves half a second after typing stops", async () => {
    const { backend, host } = setup();
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    type(doc, "가");
    await vi.advanceTimersByTimeAsync(300);
    type(doc, "나");
    await vi.advanceTimersByTimeAsync(499);
    expect(backend.memoText(doc.info.id)).toBe("");
    await vi.advanceTimersByTimeAsync(1);
    expect(backend.memoText(doc.info.id)).toBe("가나");
  });

  it("waits three seconds between saves of a large memo", async () => {
    // Over a million characters in lines of 999: one line that long would be a long-line file.
    const text = `${"x".repeat(999)}\n`.repeat(1001);
    const { backend, host } = setup({ memos: { big: fakeMemo("big.md", text) } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    type(doc, "!");
    await vi.advanceTimersByTimeAsync(2999);
    expect(backend.memoText("big")?.endsWith("!")).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(backend.memoText("big")?.endsWith("!")).toBe(true);
  });

  it("takes its title when the cursor leaves the first line", async () => {
    const { backend, host } = setup();
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    type(doc, "# 회의 준비");
    await vi.runAllTimersAsync();
    expect(doc.info.file).toBe("untitled.md");
    type(doc, "\n");
    await vi.runAllTimersAsync();
    expect(doc.info.file).toBe("회의 준비.md");
  });

  it("closing an empty new memo removes its file; one the person named stays", async () => {
    const { backend, host, changes } = setup({ memos: { named: fakeMemo("내 메모.md", "") } });
    const fresh = new MemoDoc(host, await backend.createMemo());
    fresh.startEmpty();
    type(fresh, "  \n");
    expect(await fresh.close()).toBe(true);
    expect(backend.data.memos[fresh.info.id]).toBeUndefined();
    expect(changes).toContain("deleted");
    const named = new MemoDoc(
      host,
      (await backend.listMemos()).find((m) => m.id === "named")!,
    );
    await named.ensureLoaded();
    await named.close();
    expect(backend.data.memos.named).toBeDefined();
  });

  it("closing an empty new memo leaves the file when another app has written into it", async () => {
    const { backend, host, changes } = setup();
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    // Written elsewhere, and the watcher has not said so yet.
    backend.data.memos[doc.info.id].data = fakeFile("다른 앱");
    expect(await doc.close()).toBe(true);
    expect(backend.memoText(doc.info.id)).toBe("다른 앱");
    expect(changes).not.toContain("deleted");
  });

  it("recovers a memo whose file vanished", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("a.md", "원래") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    delete backend.data.memos.a; // renamed or deleted in Finder
    type(doc, " 추가");
    await vi.runAllTimersAsync();
    expect(doc.info.id).not.toBe("a");
    expect(backend.memoText(doc.info.id)).toBe("원래 추가");
    expect(doc.notice).toBe(RECOVERED_NOTICE);
    expect(doc.info.file).toBe("a.md");
    expect(doc.info.autoTitle).toBe(false);

    // A script keeps its own name and extension instead of becoming untitled.md.
    const script = setup({ memos: { s: fakeMemo("deploy.sh", "#!/bin/bash") } });
    const other = new MemoDoc(script.host, (await script.backend.listMemos())[0]);
    await other.ensureLoaded();
    delete script.backend.data.memos.s;
    type(other, "\necho hi");
    await vi.runAllTimersAsync();
    expect(other.info.file).toBe("deploy.sh");
    expect(script.backend.memoText(other.info.id)).toBe("#!/bin/bash\necho hi");

    // A name tote cannot create (made in Finder) falls back to untitled.
    const odd = setup({ memos: { q: fakeMemo("할 일?.md", "원래") } });
    const third = new MemoDoc(odd.host, (await odd.backend.listMemos())[0]);
    await third.ensureLoaded();
    delete odd.backend.data.memos.q;
    type(third, " 추가");
    await vi.runAllTimersAsync();
    expect(third.info.file).toBe("untitled.md");
    expect(odd.backend.memoText(third.info.id)).toBe("원래 추가");
    expect(third.notice).toBe(RECOVERED_NOTICE);
    expect(Object.keys(odd.backend.data.memos)).toEqual([third.info.id]);
  });

  it("closing writes the text typed after a failed save once the disk is back", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("장보기.md", "# 장보기\n우유") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    const write = backend.writeMemo.bind(backend);
    let broken = true;
    vi.spyOn(backend, "writeMemo").mockImplementation((id, bytes) =>
      broken ? Promise.reject(new Error("locked")) : write(id, bytes),
    );
    type(doc, "\n계란");
    await vi.advanceTimersByTimeAsync(500);
    expect(doc.error).toBeInstanceOf(Error);
    expect(backend.memoText("a")).toBe("# 장보기\n우유");
    broken = false;
    expect(await doc.close()).toBe(true);
    expect(backend.memoText("a")).toBe("# 장보기\n우유\n계란");
    expect(doc.error).toBeNull();
  });

  it("closing keeps the tab while the save keeps failing", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("장보기.md", "우유") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    vi.spyOn(backend, "writeMemo").mockRejectedValue(new Error("locked"));
    type(doc, "\n계란");
    await vi.advanceTimersByTimeAsync(500);
    expect(await doc.close()).toBe(false);
    expect(doc.error).toBeInstanceOf(Error);
    expect(backend.memoText("a")).toBe("우유");
  });

  it("a window close or quit writes the text typed after a failed save", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("장보기.md", "우유") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    const write = backend.writeMemo.bind(backend);
    let broken = true;
    vi.spyOn(backend, "writeMemo").mockImplementation((id, bytes) =>
      broken ? Promise.reject(new Error("locked")) : write(id, bytes),
    );
    type(doc, "\n계란");
    await vi.advanceTimersByTimeAsync(500);
    broken = false;
    await doc.flush();
    expect(backend.memoText("a")).toBe("우유\n계란");
  });

  it("a failed save is retried after SAVE_RETRY_MS and the tab says so", async () => {
    const { backend, host, changes } = setup({
      memos: { a: fakeMemo("장보기.md", "우유") },
      failWrites: 2,
    });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    type(doc, "\n계란");
    await vi.advanceTimersByTimeAsync(500);
    expect(doc.saveFailed).toBe(true);
    expect(changes).toContain("error");
    expect(backend.data.failWrites).toBe(1);
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS - 1);
    expect(backend.data.failWrites).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(backend.data.failWrites).toBe(0);
    expect(doc.saveFailed).toBe(true);
    expect(backend.memoText("a")).toBe("우유");
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS);
    expect(doc.saveFailed).toBe(false);
    expect(doc.error).toBeNull();
    expect(backend.memoText("a")).toBe("우유\n계란");
  });

  it("a failed save whose text is undone back to the saved one is no longer failed", async () => {
    const { backend, host } = setup({
      memos: { a: fakeMemo("장보기.md", "우유") },
      failWrites: 1,
    });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    const saved = doc.state!;
    type(doc, "\n계란");
    await vi.advanceTimersByTimeAsync(500);
    expect(doc.saveFailed).toBe(true);
    doc.update({ state: saved, startState: doc.state!, docChanged: true, selectionSet: true });
    await vi.advanceTimersByTimeAsync(500);
    expect(doc.saveFailed).toBe(false);
    expect(backend.memoText("a")).toBe("우유");
  });

  it("loads once, lazily, and keeps CRLF and the BOM", async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("a\r\nb")]);
    const { backend, host } = setup({
      memos: { w: { ...fakeMemo("win.txt", ""), data: fakeFile(bytes) } },
    });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    expect(backend.data.reads).toEqual({});
    await Promise.all([doc.ensureLoaded(), doc.ensureLoaded()]);
    expect(backend.data.reads).toEqual({ w: 1 });
    type(doc, "c");
    await vi.runAllTimersAsync();
    expect([...fromBase64(backend.data.memos.w.data)]).toEqual([
      0xef,
      0xbb,
      0xbf,
      ...utf8("a\r\nbc"),
    ]);
  });

  it("does not read files it cannot show", async () => {
    const { backend, host } = setup({ memos: { p: fakeMemo("사진.png", "") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    expect(doc.problem).toBe("binary");
    expect(backend.data.reads).toEqual({});
  });

  it("a text file with a line over the long-line limit does not load into the editor", async () => {
    const { backend, host } = setup({
      memos: { a: fakeMemo("one-line.json", "x".repeat(LONG_LINE_LIMIT + 1)) },
    });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    expect(doc.problem).toBe("long-line");
    expect(doc.state).toBeNull();
  });

  it("restores the session's selection, pulled into the text", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("a.md", "abc") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    doc.restoreSelection = { ranges: [{ anchor: 2, head: 99 }], main: 0 };
    await doc.ensureLoaded();
    const { anchor, head } = doc.state!.selection.main;
    expect([anchor, head]).toEqual([2, 3]);
  });

  it("moves a .md memo without a language to the language its first line names, once", async () => {
    const { backend, host } = setup();
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    type(doc, "#!/bin/sh");
    await vi.runAllTimersAsync();
    expect(doc.info.file).toBe("untitled.md");
    // Leaving line 1 detects; the title waits for the cursor to leave the title line (line 2).
    type(doc, "\necho hi");
    await vi.runAllTimersAsync();
    expect(doc.info.file).toBe("untitled.sh");
    expect(doc.info.language).toBe("shellscript");
    expect(backend.data.memos[doc.info.id].language).toBe("shellscript");
    // Never back: the first line changes, the language stays.
    type(doc, "# just a note", 0);
    await doc.leave();
    expect(doc.info.file).toBe("just a note#! bin sh.sh");
    expect(doc.info.language).toBe("shellscript");
  });

  it("leaves a name another window just gave the memo, though this tab has not heard yet", async () => {
    // Its title is its name already, so leaving asks for no title, which would bring the news.
    const { backend, host } = setup({
      memos: { a: fakeMemo("x.md", "#!/bin/sh\nx", { autoTitle: true }) },
    });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    // Another window renamed it; this tab's info still says tote names it.
    Object.assign(backend.data.memos.a, { file: "notes.md", autoTitle: false });
    expect(doc.info.autoTitle).toBe(true);
    await doc.leave();
    expect(backend.data.memos[doc.info.id].file).toBe("notes.md");
    expect(backend.data.memos[doc.info.id].language).toBeUndefined();
    expect(doc.info).toMatchObject({ file: "notes.md", autoTitle: false });
  });

  it("takes the whole listed info when it follows another window's rename", async () => {
    const { backend, host } = setup({
      memos: { a: fakeMemo("x.md", "t\nold", { modifiedMs: 1 }) },
    });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    const asked = doc.infoChanges;
    // Another app changed it (the tab rereads, its info stays), then another window renamed it.
    Object.assign(backend.data.memos.a, { file: "y.md", autoTitle: false, modifiedMs: 9 });
    backend.data.memos.a.data = fakeFile("t\nnew");
    const listed = (await backend.listMemos())[0];
    doc.follow(listed, asked);
    expect(doc.info).toEqual(listed);
  });

  it("is not undone by a listing that set out before its language change", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("x.md", "print(1)") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    const asked = doc.infoChanges;
    const listed = (await backend.listMemos())[0];
    await doc.changeLanguage(fakeLanguages.find((l) => l.id === "python")!);
    doc.follow(listed, asked);
    expect(doc.info).toMatchObject({ file: "x.py", language: "python" });
  });

  it("detects on leave even when the cursor never left line 1", async () => {
    const { backend, host } = setup();
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    type(doc, '{"a": 1}');
    await doc.leave();
    expect(doc.info).toMatchObject({ file: "{ a 1}.json", language: "json" });
  });

  it("does not detect for a memo that already has a language or is not .md", async () => {
    const { backend, host } = setup({
      memos: {
        a: fakeMemo("a.md", "#!/bin/sh"),
        b: fakeMemo("b.txt", "#!/bin/sh"),
      },
    });
    backend.data.memos.a.language = "markdown";
    const a = new MemoDoc(
      host,
      (await backend.listMemos()).find((m) => m.id === "a")!,
    );
    const b = new MemoDoc(
      host,
      (await backend.listMemos()).find((m) => m.id === "b")!,
    );
    await a.ensureLoaded();
    await b.ensureLoaded();
    await a.leave();
    await b.leave();
    expect(a.info.file).toBe("a.md");
    expect(b.info.file).toBe("b.txt");
  });

  it("a rename to another extension drops the picked language and reloads the language data", async () => {
    const { backend, host } = setup();
    // The controller's rule: the picked language, else the file name's. The data names its language.
    host.languageOf = (doc) =>
      fakeLanguages.find((l) =>
        doc.language
          ? l.id === doc.language
          : l.extensions.includes(splitName(doc.fileName).ext.toLowerCase()),
      );
    host.languageConfig = async (lang) => ({ wordChars: lang?.id ?? "" });
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    await doc.changeLanguage(fakeLanguages.find((l) => l.id === "python")!);
    await doc.rename("script.PY");
    expect(doc.language).toBe("python");
    await doc.rename("script.sh");
    await vi.runAllTimersAsync();
    expect(doc.language).toBeNull();
    expect(backend.data.memos[doc.info.id].language).toBeUndefined();
    expect(doc.languageData).toEqual({ wordChars: "shellscript" });
  });

  it("does not move a memo the person named, even one named .md", async () => {
    const { backend, host } = setup();
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    type(doc, "#!/bin/sh");
    await doc.rename("notes.md");
    type(doc, "\necho hi");
    await doc.leave();
    expect(doc.info).toMatchObject({ file: "notes.md", autoTitle: false });
    expect(doc.info.language).toBeUndefined();
  });

  it("loads without waiting for the language data, which follows when it comes", async () => {
    const { host, changes } = setup({ files: { "/x/a.md": fakeFile("# 제목") } });
    let answer = (_data: { wordChars: string }) => {};
    host.languageConfig = () => new Promise((resolve) => (answer = resolve));
    const doc = new ExternalDoc(host, "/x/a.md");
    let loaded = false;
    void doc.ensureLoaded().then(() => (loaded = true));
    await vi.runAllTimersAsync();
    expect(loaded).toBe(true);
    expect(doc.state?.doc.toString()).toBe("# 제목");
    expect(changes).not.toContain("language");
    answer({ wordChars: "-" });
    await vi.runAllTimersAsync();
    expect(doc.languageData).toEqual({ wordChars: "-" });
    expect(changes).toContain("language");
  });

  it("keeps the language data of the latest change when the answers cross", async () => {
    const { host } = setup({ files: { "/x/a.txt": fakeFile("x") } });
    const answers: (() => void)[] = [];
    host.languageOf = (doc) => fakeLanguages.find((l) => l.id === doc.language);
    host.languageConfig = (lang) =>
      lang
        ? new Promise((resolve) => answers.push(() => resolve({ wordChars: lang.id })))
        : Promise.resolve({});
    const doc = new ExternalDoc(host, "/x/a.txt");
    await doc.ensureLoaded();
    const first = doc.changeLanguage(fakeLanguages.find((l) => l.id === "python")!);
    const second = doc.changeLanguage(fakeLanguages.find((l) => l.id === "sql")!);
    answers[1]();
    answers[0]();
    await Promise.all([first, second]);
    expect(doc.languageData).toEqual({ wordChars: "sql" });
  });

  it("changeLanguage renames a memo and records the language; an external file only remembers it", async () => {
    const { backend, host, changes } = setup({ files: { "/x/a.txt": fakeFile("x") } });
    const memo = new MemoDoc(host, await backend.createMemo());
    memo.startEmpty();
    await memo.changeLanguage(fakeLanguages.find((l) => l.id === "python")!);
    expect(memo.info.file).toBe("untitled.py");
    expect(memo.language).toBe("python");
    expect(changes).toContain("language");
    const ext = new ExternalDoc(host, "/x/a.txt");
    await ext.ensureLoaded();
    await ext.changeLanguage(fakeLanguages.find((l) => l.id === "python")!);
    expect(ext.language).toBe("python");
    expect(backend.data.files["/x/a.txt"]).toBe(fakeFile("x"));
  });

  /** Holds the backend's `name` calls until `go`, and says how many came. */
  function held(backend: FakeBackend, name: "retitleMemo" | "deleteMemo") {
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    const real = backend[name].bind(backend) as (...args: unknown[]) => Promise<never>;
    const call = vi.spyOn(backend, name).mockImplementation(async (...args: unknown[]) => {
      await gate;
      return real(...args);
    });
    return { go, call };
  }

  it("a key typed while the close names the memo is saved before the tab goes", async () => {
    const { backend, host } = setup();
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    type(doc, "제목");
    const naming = held(backend, "retitleMemo");
    const closing = doc.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(naming.call).toHaveBeenCalledTimes(1);
    type(doc, " 하나");
    naming.go();
    expect(await closing).toBe(true);
    expect(backend.memoText(doc.info.id)).toBe("제목 하나");
    expect(doc.info.file).toBe("제목 하나.md");

    // Opened again at once and edited: no write of the closed tab is left to go over it.
    const again = new MemoDoc(host, (await backend.listMemos())[0]);
    await again.ensureLoaded();
    type(again, " 둘");
    await again.saveNow();
    await vi.runAllTimersAsync();
    expect(backend.memoText(doc.info.id)).toBe("제목 하나 둘");
  });

  it("a memo whose save fails stays open, and closed on a later try leaves no retry behind", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("a.md", "가") }, failWrites: 3 });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    type(doc, "나");
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(doc.saveFailed).toBe(true);
    // The write waiting and one more try fail too: nothing is dropped, the retry goes on.
    expect(await doc.close()).toBe(false);
    expect([doc.saveFailed, doc.unwritten]).toEqual([true, true]);

    backend.data.failWrites = 0;
    expect(await doc.close()).toBe(true);
    doc.end();
    expect(vi.getTimerCount()).toBe(0);
    const again = new MemoDoc(host, (await backend.listMemos())[0]);
    await again.ensureLoaded();
    type(again, "다");
    await again.saveNow();
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS * 2);
    expect(backend.memoText("a")).toBe("가나다");
  });

  it("a tab gone writes nothing more, whatever still reaches it", async () => {
    const { backend, host } = setup({ memos: { a: fakeMemo("a.md", "가") } });
    const doc = new MemoDoc(host, (await backend.listMemos())[0]);
    await doc.ensureLoaded();
    expect(await doc.close()).toBe(true);
    doc.end();
    type(doc, "나");
    await vi.runAllTimersAsync();
    expect(backend.memoText("a")).toBe("가");
  });

  it("a key typed while the close deletes the empty memo is saved before the tab goes", async () => {
    const { backend, host } = setup({ memos: {} });
    const doc = new MemoDoc(host, await backend.createMemo());
    doc.startEmpty();
    const deleting = held(backend, "deleteMemo");
    const closing = doc.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(deleting.call).toHaveBeenCalledTimes(1);
    type(doc, "가");
    deleting.go();
    expect(await closing).toBe(true);
    expect((await backend.listMemos()).map(({ id }) => backend.memoText(id))).toEqual(["가"]);
    expect(host.writes.pending()).toBe(0);
  });
});

describe("MemoDoc outside changes", () => {
  async function opened(text: string, options: { autoTitle?: boolean; file?: string } = {}) {
    const ctx = setup({
      memos: { a: fakeMemo(options.file ?? "a.md", text, { autoTitle: options.autoTitle }) },
    });
    const doc = new MemoDoc(ctx.host, (await ctx.backend.listMemos())[0]);
    await doc.ensureLoaded();
    return { ...ctx, doc };
  }

  it("an outside modification with nothing unsaved reloads and keeps the selection", async () => {
    const { backend, doc, changes } = await opened("첫 줄\n둘째 줄");
    const start = doc.state!;
    const moved = start.update({ selection: { anchor: 4 } }).state;
    doc.update({ state: moved, startState: start, docChanged: false, selectionSet: true });
    backend.data.memos.a.data = fakeFile("다른 앱이 고친 첫 줄\n둘째 줄");
    await doc.onOutside({ kind: "modified", id: "a" });
    expect(doc.state!.doc.toString()).toBe("다른 앱이 고친 첫 줄\n둘째 줄");
    expect(doc.state!.selection.main.head).toBe(4);
    expect(doc.banner).toBeNull();
    expect(changes).toContain("reloaded");
    // Shorter than where the cursor was: it goes to the end.
    backend.data.memos.a.data = fakeFile("짧");
    await doc.onOutside({ kind: "modified", id: "a" });
    expect(doc.state!.doc.toString()).toBe("짧");
    expect(doc.state!.selection.main.head).toBe(1);
    // A reload is not an edit: nothing is written back.
    await vi.runAllTimersAsync();
    expect(backend.data.memos.a.modifiedMs).toBe(1);
  });

  it("an outside modification with unsaved text raises the conflict banner", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.banner?.text).toBe(CONFLICT_TEXT);
    expect(doc.banner?.actions.map((a) => a.label)).toEqual([
      "파일 버전 사용",
      "내 변경 사항 사용",
    ]);
    expect(doc.state!.doc.toString()).toBe("원래 내 글");
    // The save waits for the choice: the other app's text stays on disk meanwhile.
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS * 4);
    expect(backend.memoText("a")).toBe("다른 앱");
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(backend.memoText("a")).toBe("원래 내 글");
    expect(doc.banner).toBeNull();
  });

  it("파일 버전 사용 takes the disk's text and drops the unsaved edit", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(doc.state!.doc.toString()).toBe("다른 앱");
    expect(doc.banner).toBeNull();
    expect(backend.memoText("a")).toBe("다른 앱");
  });

  /** `원래` with ` 내 글` typed after it, and 파일 버전 사용 picked over another app's `disk`. */
  async function tookFile(disk: string | Uint8Array = "다른 앱") {
    const ctx = await opened("원래");
    type(ctx.doc, " 내 글");
    ctx.backend.data.memos.a.data = fakeFile(disk);
    await ctx.doc.onOutside({ kind: "modified", id: "a" });
    ctx.doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    return ctx;
  }

  it("one ⌘Z after 파일 버전 사용 brings back the text it replaced, and the next what was before", async () => {
    const { doc } = await tookFile();
    // Typed at the very moment of the choice, before it and after it: three steps all the same.
    type(doc, "!");
    press(doc, undo);
    expect(textOf(doc)).toBe("다른 앱");
    press(doc, undo);
    expect(textOf(doc)).toBe("원래 내 글");
    press(doc, undo);
    expect(textOf(doc)).toBe("원래");
    expect(press(doc, undo)).toBe(false);
    press(doc, redo);
    press(doc, redo);
    expect(textOf(doc)).toBe("다른 앱");
  });

  it("파일 버전 사용 leaves nothing to save, and the file's own format is what later saves keep", async () => {
    const { backend, doc } = await tookFile("\uFEFF다른\r\n앱\r\n");
    expect(textOf(doc)).toBe("다른\n앱\n");
    expect(doc.unwritten).toBe(false);
    expect(doc.dirty).toBe(false);
    await doc.flush();
    expect(backend.data.memoWrites).toEqual({});
    type(doc, "!");
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(fromBase64(backend.data.memos.a.data)).toEqual(utf8("\uFEFF다른\r\n앱\r\n!"));
  });

  it("the text ⌘Z brings back after 파일 버전 사용 is saved as typed text is", async () => {
    const { backend, doc } = await tookFile();
    press(doc, undo);
    expect(doc.unwritten).toBe(true);
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(backend.memoText("a")).toBe("원래 내 글");
    expect(doc.banner).toBeNull();
  });

  it("the text ⌘Z brings back does not go over what the file has come to hold since", async () => {
    // Written again after the choice, and the watcher has not said so by the save.
    const { backend, doc } = await tookFile();
    backend.data.memos.a.data = fakeFile("또 다른 앱");
    press(doc, undo);
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(backend.memoText("a")).toBe("또 다른 앱");
    expect(doc.banner?.kind).toBe("conflict");
    expect(textOf(doc)).toBe("원래 내 글");

    // The watcher is first, in the save's half second.
    const heard = await tookFile();
    press(heard.doc, undo);
    heard.backend.data.memos.a.data = fakeFile("또 다른 앱");
    await heard.doc.onOutside({ kind: "modified", id: "a" });
    await vi.runAllTimersAsync();
    expect(heard.backend.memoText("a")).toBe("또 다른 앱");
    expect(heard.doc.banner?.kind).toBe("conflict");
    expect(textOf(heard.doc)).toBe("원래 내 글");
  });

  it("text typed while 파일 버전 사용 reads the file comes back with ⌘Z too", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    const release = slowRead(backend, "readMemo");
    doc.banner!.actions[0].run();
    await vi.advanceTimersByTimeAsync(0);
    type(doc, " 더");
    release();
    await vi.runAllTimersAsync();
    expect(textOf(doc)).toBe("다른 앱");
    expect(backend.memoText("a")).toBe("다른 앱");
    expect(doc.unwritten).toBe(false);
    press(doc, undo);
    expect(textOf(doc)).toBe("원래 내 글 더");
  });

  /** Another app writes `text` into memo `a`, and the watcher says so. */
  async function writtenElsewhere(backend: FakeBackend, doc: MemoDoc, text: string) {
    backend.data.memos.a.data = fakeFile(text);
    await doc.onOutside({ kind: "modified", id: "a" });
    await vi.runAllTimersAsync();
  }

  it("quiet rereads after 파일 버전 사용 keep the replaced text one ⌘Z away", async () => {
    const { backend, doc } = await tookFile();
    // More often than the history has room for steps: an app that saves as it is typed in.
    for (let i = 1; i <= 150; i++) await writtenElsewhere(backend, doc, `다른 앱 ${i}`);
    expect(textOf(doc)).toBe("다른 앱 150");
    expect(doc.banner).toBeNull();
    expect(backend.data.memoWrites).toEqual({});
    expect(undone(doc)).toEqual(["원래 내 글", "원래"]);
  });

  it("a quiet reread over text typed after 파일 버전 사용 is a step of its own", async () => {
    const { backend, doc } = await tookFile();
    type(doc, "!");
    await vi.runAllTimersAsync();
    await writtenElsewhere(backend, doc, "또 다른 앱");
    expect(textOf(doc)).toBe("또 다른 앱");
    expect(undone(doc)).toEqual(["다른 앱!", "다른 앱", "원래 내 글", "원래"]);
  });

  it("a quiet reread is still no step of ⌘Z", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    await vi.runAllTimersAsync();
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    expect(textOf(doc)).toBe("다른 앱");
    expect(press(doc, undo)).toBe(false);
  });

  /** `원래` with ` 내 글` typed after it, and another app's `disk` asked about. */
  async function askedOver(disk: string | Uint8Array = "다른 앱") {
    const ctx = await opened("원래");
    type(ctx.doc, " 내 글");
    ctx.backend.data.memos.a.data = fakeFile(disk);
    await ctx.doc.onOutside({ kind: "modified", id: "a" });
    const keepMine = async () => {
      ctx.doc.banner!.actions[1].run();
      await vi.runAllTimersAsync();
    };
    return { ...ctx, keepMine, writes: vi.spyOn(ctx.backend, "writeMemo") };
  }

  const written = (writes: { mock: { calls: unknown[][] } }, at = 1) =>
    writes.mock.calls.map((call) => new TextDecoder().decode(call[at] as Uint8Array));

  it("⌘Z after 내 변경 사항 사용 goes to the text it went over, then back to mine and on", async () => {
    const { backend, doc, keepMine, writes } = await askedOver();
    const before = doc.state!;
    const titled = vi.spyOn(backend, "retitleMemo");
    await keepMine();
    expect(textOf(doc)).toBe("원래 내 글");
    expect(doc.state!.selection.eq(before.selection)).toBe(true);
    // The text in between is in no write and no title.
    expect(written(writes)).toEqual(["원래 내 글"]);
    expect(titled).not.toHaveBeenCalled();
    type(doc, "!");
    expect(undone(doc)).toEqual(["원래 내 글", "다른 앱", "원래 내 글", "원래"]);
  });

  it("the other app's text ⌘Z brings back after 내 변경 사항 사용 is saved as typed text is", async () => {
    const { backend, doc, keepMine } = await askedOver();
    await keepMine();
    press(doc, undo);
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(backend.memoText("a")).toBe("다른 앱");
    expect(doc.banner).toBeNull();
  });

  it("내 변경 사항 사용 asks again when the file changes between its read and its write", async () => {
    const { backend, host, doc, keepMine, writes } = await askedOver();
    host.settle = async () => {
      backend.data.memos.a.data = fakeFile("또 다른 앱");
      host.settle = async () => {};
    };
    await keepMine();
    expect(backend.memoText("a")).toBe("또 다른 앱");
    expect(doc.banner?.kind).toBe("conflict");
    expect(textOf(doc)).toBe("원래 내 글");
    await keepMine();
    expect(backend.memoText("a")).toBe("원래 내 글");
    expect(doc.banner).toBeNull();
    expect(writes).toHaveBeenCalledTimes(2);
    expect(undone(doc).slice(0, 2)).toEqual(["또 다른 앱", "원래 내 글"]);
  });

  it("a write of 내 변경 사항 사용 that fails is tried again without a second step", async () => {
    const { backend, doc } = await askedOver();
    // The save, and the second try `saveNow` makes at once.
    backend.data.failWrites = 2;
    doc.banner!.actions[1].run();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.saveFailed).toBe(true);
    expect(backend.memoText("a")).toBe("다른 앱");
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS);
    expect(doc.saveFailed).toBe(false);
    expect(backend.memoText("a")).toBe("원래 내 글");
    expect(undone(doc)).toEqual(["다른 앱", "원래 내 글", "원래"]);
  });

  it.each([
    ["a video", VIDEO],
    ["text with a line too long to show", "x".repeat(LONG_LINE_LIMIT + 1)],
  ])("내 변경 사항 사용 over %s writes as before, with nothing for ⌘Z", async (_what, disk) => {
    const { backend, doc, keepMine, writes } = await askedOver(disk);
    await keepMine();
    expect(backend.memoText("a")).toBe("원래 내 글");
    expect(writes).toHaveBeenCalledTimes(1);
    expect(doc.banner).toBeNull();
    expect(undone(doc)).toEqual(["원래"]);
  });

  it("내 변경 사항 사용 does not read a file too large for the editor", async () => {
    const { backend, doc, listing, keepMine } = await askedOver();
    listing.push({ ...doc.info, size: MAX_EDITOR_BYTES + 1 });
    const read = vi.spyOn(backend, "readMemo");
    await keepMine();
    expect(read).not.toHaveBeenCalled();
    expect(backend.memoText("a")).toBe("원래 내 글");
    expect(undone(doc)).toEqual(["원래"]);
  });

  it("내 변경 사항 사용 over a memo gone meanwhile writes it as a new one, as before", async () => {
    const { backend, doc, keepMine } = await askedOver();
    delete backend.data.memos.a;
    await keepMine();
    expect(backend.memoText(doc.info.id)).toBe("원래 내 글");
    expect(doc.notice).toBe(RECOVERED_NOTICE);
    expect(undone(doc)).toEqual(["원래"]);
  });

  /** `askedOver`, with what 「비교…」 shows of it. */
  async function comparing(disk: string | Uint8Array = "다른 앱") {
    const ctx = await askedOver(disk);
    return { ...ctx, shown: (await ctx.doc.compared())! };
  }

  it("「비교…」 has both texts and writes nothing", async () => {
    const { backend, doc, writes, shown } = await comparing("\uFEFF다른\r\n앱");
    expect(shown.mine).toBe("원래 내 글");
    expect(shown.theirs).toEqual({ text: "다른\n앱", eol: "\r\n", bom: true });
    expect(shown.sameFormat).toBe(false);
    await vi.runAllTimersAsync();
    expect(writes).not.toHaveBeenCalled();
    expect(doc.banner?.kind).toBe("conflict");
    expect(backend.data.memoWrites).toEqual({});
  });

  it("「비교…」 has nothing for a file that is no text, gone, or no longer asked about", async () => {
    for (const disk of [VIDEO, "x".repeat(LONG_LINE_LIMIT + 1)])
      expect(await (await askedOver(disk)).doc.compared()).toBeNull();
    const gone = await askedOver();
    delete gone.backend.data.memos.a;
    expect(await gone.doc.compared()).toBeNull();
    const answered = await askedOver();
    await answered.keepMine();
    expect(await answered.doc.compared()).toBeNull();
  });

  it.each(["disk", "mine"] as const)(
    "the answer %s from 「비교…」 is not given over a text that was not shown",
    async (pick) => {
      const { backend, doc, writes, shown } = await comparing();
      // Written again behind the window, and not reported yet.
      backend.data.memos.a.data = fakeFile("또 다른 앱");
      expect(await doc.answer(pick, shown.theirs)).toBe(false);
      await vi.runAllTimersAsync();
      expect(backend.memoText("a")).toBe("또 다른 앱");
      expect(textOf(doc)).toBe("원래 내 글");
      expect(doc.banner?.kind).toBe("conflict");
      expect(writes).not.toHaveBeenCalled();
      expect(undone(doc)).toEqual(["원래"]);
      // Shown as it is now, it is.
      const again = await comparing();
      expect(await again.doc.answer(pick, again.shown.theirs)).toBe(true);
      expect(again.doc.banner).toBeNull();
      expect(textOf(again.doc)).toBe(pick === "disk" ? "다른 앱" : "원래 내 글");
    },
  );

  it.each(["disk", "mine"] as const)(
    "the answer %s from 「비교…」 is not given when the file has become a video, or gone",
    async (pick) => {
      for (const change of ["video", "gone"]) {
        const { backend, doc, shown } = await comparing();
        if (change === "video") backend.data.memos.a.data = fakeFile(VIDEO);
        else delete backend.data.memos.a;
        expect(await doc.answer(pick, shown.theirs)).toBe(false);
        expect(textOf(doc)).toBe("원래 내 글");
        expect(doc.problem).toBeNull();
        expect(doc.banner?.kind).toBe("conflict");
        expect(doc.unwritten).toBe(true);
      }
    },
  );

  it("says when the file changes again while the conflict is open", async () => {
    const { backend, doc, changes } = await askedOver();
    changes.length = 0;
    backend.data.memos.a.data = fakeFile("또 다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    expect(changes).toContain("theirs");
    expect(doc.banner?.kind).toBe("conflict");
  });

  it("a save that meets another app's text the watcher has not reported asks instead of writing", async () => {
    const { backend, doc, changes } = await opened("원래");
    type(doc, " 내 글");
    // Written elsewhere inside the save's half second: no `onOutside` yet.
    backend.data.memos.a.data = fakeFile("다른 앱");
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(backend.memoText("a")).toBe("다른 앱");
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.state!.doc.toString()).toBe("원래 내 글");
    // Not a failed save: nothing is reported, and nothing tries again.
    expect(doc.saveFailed).toBe(false);
    expect(doc.error).toBeNull();
    expect(changes).not.toContain("error");
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS * 2);
    expect(backend.memoText("a")).toBe("다른 앱");
    // The watcher's report, late, changes nothing.
    await doc.onOutside({ kind: "modified", id: "a" });
    expect(doc.state!.doc.toString()).toBe("원래 내 글");
    expect(backend.memoText("a")).toBe("다른 앱");
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(backend.memoText("a")).toBe("원래 내 글");
    expect(doc.banner).toBeNull();

    // 내 변경 사항 사용 was for that one write: the next change elsewhere asks again.
    type(doc, "!");
    backend.data.memos.a.data = fakeFile("또 다른 앱");
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(backend.memoText("a")).toBe("또 다른 앱");
    expect(doc.banner?.kind).toBe("conflict");
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(doc.state!.doc.toString()).toBe("또 다른 앱");
    // From the disk's text on, saves are plain saves again.
    type(doc, "?");
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(backend.memoText("a")).toBe("또 다른 앱?");
    expect(doc.banner).toBeNull();
  });

  it("내 변경 사항 사용 that could not be written does not outlive 파일 버전 사용", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    // The disk is full when 내 변경 사항 사용 is picked — for the write and for the second try a save makes
    // at once: it waits for its retry.
    backend.data.failWrites = 2;
    doc.banner!.actions[1].run();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.saveFailed).toBe(true);
    // Changed again before the retry, and this time the disk's text is taken.
    backend.data.memos.a.data = fakeFile("또 다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(doc.state!.doc.toString()).toBe("또 다른 앱");
    // The earlier answer is spent: a later change is asked about, not written over.
    type(doc, "!");
    backend.data.memos.a.data = fakeFile("세 번째");
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(backend.memoText("a")).toBe("세 번째");
    expect(doc.banner?.kind).toBe("conflict");
  });

  it("내 변경 사항 사용 that could not be written is retried as a plain save", async () => {
    const chosen = async () => {
      const ctx = await opened("원래");
      type(ctx.doc, " 내 글");
      ctx.backend.data.memos.a.data = fakeFile("다른 앱");
      await ctx.doc.onOutside({ kind: "modified", id: "a" });
      // The disk is full for the write 내 변경 사항 사용 asks for and for the second try made at once.
      ctx.backend.data.failWrites = 2;
      ctx.doc.banner!.actions[1].run();
      await vi.advanceTimersByTimeAsync(0);
      expect(ctx.doc.saveFailed).toBe(true);
      return ctx;
    };
    // The file is as it was when 내 변경 사항 사용 was picked: the retry writes over it, unasked.
    const same = await chosen();
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS);
    expect(same.backend.memoText("a")).toBe("원래 내 글");
    expect(same.doc.banner).toBeNull();
    expect(same.doc.saveFailed).toBe(false);

    // Another app wrote again before the retry, unreported: that was not chosen against.
    const changed = await chosen();
    changed.backend.data.memos.a.data = fakeFile("또 다른 앱");
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS);
    expect(changed.backend.memoText("a")).toBe("또 다른 앱");
    expect(changed.doc.banner?.kind).toBe("conflict");
    expect(changed.doc.saveFailed).toBe(false);
  });

  it("a retried save that meets another app's text stops retrying and takes its failure along", async () => {
    const { backend, doc, changes } = await opened("원래");
    backend.data.failWrites = 1;
    type(doc, " 내 글");
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(doc.saveFailed).toBe(true);
    backend.data.memos.a.data = fakeFile("다른 앱");
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS);
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.saveFailed).toBe(false);
    expect(doc.error).toBeNull();
    expect(changes).toContain("recovered");
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS * 2);
    expect(backend.memoText("a")).toBe("다른 앱");
  });

  /** Holds the next `read` of `backend` until the returned function is called. The fake has
   * served it by then, as the native side has while its answer is on the way. */
  function holdRead(backend: FakeBackend, read: "readMemo" | "readExternal"): () => void {
    const real = backend[read].bind(backend);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(backend, read).mockImplementationOnce(async (target) => {
      const bytes = await real(target);
      await held;
      return bytes;
    });
    return release;
  }

  it("a reread answered late does not replace what was typed meanwhile, nor does its save go out", async () => {
    const { backend, doc } = await opened("원래");
    const release = holdRead(backend, "readMemo");
    backend.data.memos.a.data = fakeFile("다른 앱");
    const heard = doc.onOutside({ kind: "modified", id: "a" });
    type(doc, " 내 글");
    // The save's time comes while the read is out. The native side already counts the tab as
    // holding what it read, so a save now would pass as an edit of text the tab never showed.
    await vi.advanceTimersByTimeAsync(MEMO_SAVE_DELAY_MS);
    expect(backend.memoText("a")).toBe("다른 앱");
    release();
    await heard;
    await vi.runAllTimersAsync();
    expect(doc.state!.doc.toString()).toBe("원래 내 글");
    expect(doc.banner?.kind).toBe("conflict");
    expect(backend.memoText("a")).toBe("다른 앱");
  });

  it("a cursor moved while a reread is out is not an edit: the reread is taken", async () => {
    const { backend, doc } = await opened("첫 줄\n둘째 줄");
    const release = holdRead(backend, "readMemo");
    backend.data.memos.a.data = fakeFile("다른 앱이 고친 첫 줄\n둘째 줄");
    const heard = doc.onOutside({ kind: "modified", id: "a" });
    const start = doc.state!;
    const moved = start.update({ selection: { anchor: 4 } }).state;
    doc.update({ state: moved, startState: start, docChanged: false, selectionSet: true });
    release();
    await heard;
    expect(doc.state!.doc.toString()).toBe("다른 앱이 고친 첫 줄\n둘째 줄");
    expect(doc.state!.selection.main.head).toBe(4);
    expect(doc.banner).toBeNull();
  });

  it("text typed and taken back while a reread is out is not an edit either", async () => {
    const { backend, doc } = await opened("원래");
    const release = holdRead(backend, "readMemo");
    backend.data.memos.a.data = fakeFile("다른 앱");
    const heard = doc.onOutside({ kind: "modified", id: "a" });
    type(doc, "!");
    const typed = doc.state!;
    const back = typed.update({ changes: { from: typed.doc.length - 1, to: typed.doc.length } });
    doc.update({ state: back.state, startState: typed, docChanged: true, selectionSet: true });
    release();
    await heard;
    await vi.runAllTimersAsync();
    expect(doc.state!.doc.toString()).toBe("다른 앱");
    expect(doc.banner).toBeNull();
    expect(backend.memoText("a")).toBe("다른 앱");
  });

  it("a window close or quit whose save meets another app's text keeps both", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.flush();
    expect(backend.memoText("a")).toBe("다른 앱");
    expect(doc.info.id).not.toBe("a");
    expect(backend.memoText(doc.info.id)).toBe("원래 내 글");
    expect(doc.saveFailed).toBe(false);
  });

  it("a window close or quit with the conflict open keeps both: the file and 내 변경 사항 사용 as a new memo", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    // Leaving the tab (or the window hiding) is not a choice: the conflict stays open.
    await doc.leave();
    expect(backend.memoText("a")).toBe("다른 앱");
    expect(doc.banner?.kind).toBe("conflict");
    await doc.flush();
    expect(backend.memoText("a")).toBe("다른 앱");
    expect(doc.info.id).not.toBe("a");
    expect(doc.info.file).toBe("a 2.md");
    expect(backend.memoText(doc.info.id)).toBe("원래 내 글");
    expect(doc.notice).toBeNull();
    expect(doc.banner?.kind).toBe("info");
    expect(doc.banner?.text).toBe(conflictKeptText("a"));
    expect(doc.conflictKept?.memoId).toBe("a");
    // 「닫기」 ends the note.
    doc.banner!.actions.at(-1)!.run();
    expect(doc.banner).toBeNull();
    expect(doc.conflictKept).toBeNull();
    // From here the tab is the new memo: typing saves there, the file stays the other app's.
    type(doc, "!");
    await vi.runAllTimersAsync();
    expect(backend.memoText(doc.info.id)).toBe("원래 내 글!");
    expect(backend.memoText("a")).toBe("다른 앱");
  });

  /** A memo that kept a conflict (`a` holds the other app's text), now its own memo. */
  async function keptConflict() {
    const ctx = await opened("원래");
    type(ctx.doc, " 내 글");
    ctx.backend.data.memos.a.data = fakeFile("다른 앱");
    await ctx.doc.onOutside({ kind: "modified", id: "a" });
    await ctx.doc.flush();
    return { ...ctx, id: ctx.doc.info.id };
  }

  it("the conflict-kept banner comes back once a later banner is settled", async () => {
    const { backend, doc, id } = await keptConflict();
    const kept = { memoId: "a" };
    expect(doc.conflictKept).toEqual(kept);

    type(doc, "!");
    backend.data.memos[id].data = fakeFile("또 다른 앱");
    await doc.onOutside({ kind: "modified", id });
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.conflictKept).toEqual(kept);
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(doc.banner?.kind).toBe("info");
    expect(doc.banner?.text).toBe(conflictKeptText("a"));
    expect(doc.conflictKept).toEqual(kept);

    delete backend.data.memos[id];
    await doc.onOutside({ kind: "removed", id, file: "a 2.md" });
    expect(doc.banner?.kind).toBe("deleted");
    expect(doc.conflictKept).toEqual(kept);
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(doc.banner?.kind).toBe("info");
    expect(doc.banner?.text).toBe(conflictKeptText("a"));
    expect(doc.conflictKept).toEqual(kept);
  });

  it("only 닫기 ends the conflict-kept banner", async () => {
    const { backend, doc, id } = await keptConflict();
    doc.banner!.actions.at(-1)!.run();
    expect(doc.banner).toBeNull();
    expect(doc.conflictKept).toBeNull();
    // A quiet re-read clears with `setBanner(null)`: nothing is left to bring back.
    backend.data.memos[id].data = fakeFile("바깥 글");
    await doc.onOutside({ kind: "modified", id });
    expect(doc.state!.doc.toString()).toBe("바깥 글");
    expect(doc.banner).toBeNull();
    expect(doc.conflictKept).toBeNull();
  });

  it("a conflict undone back to the saved text still keeps both at close or quit", async () => {
    const { backend, doc } = await opened("원래");
    const saved = doc.state!;
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    // Undone: the text is what tote saved last, yet the file holds the other app's.
    doc.update({ state: saved, startState: doc.state!, docChanged: true, selectionSet: true });
    expect(await doc.close()).toBe(false);
    await doc.flush();
    expect(backend.memoText("a")).toBe("다른 앱");
    expect(backend.memoTextByFile("a 2.md")).toBe("원래");
    expect(doc.banner?.kind).toBe("info");
  });

  it("a close or quit whose new memo cannot be written leaves the save failed", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    backend.importMemo = async () => {
      throw new BackendError("io", "no space left on device");
    };
    await doc.flush();
    expect(backend.memoText("a")).toBe("다른 앱");
    // The quit asks first (a failed save is what holds it), and the choice is still open.
    expect(doc.saveFailed).toBe(true);
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.state!.doc.toString()).toBe("원래 내 글");
  });

  it("a memo reread into text it cannot show is read again when the file is mended", async () => {
    const { backend, doc, changes } = await opened("원래");
    backend.data.memos.a.data = fakeFile(new Uint8Array([0x63, 0xe9]));
    await doc.onOutside({ kind: "modified", id: "a" });
    expect(doc.state).toBeNull();
    expect(doc.problem).toBe("not-utf8");
    backend.data.memos.a.data = fakeFile("고침");
    changes.length = 0;
    await doc.onOutside({ kind: "modified", id: "a" });
    expect(doc.problem).toBeNull();
    expect(doc.state!.doc.toString()).toBe("고침");
    expect(changes).toContain("reloaded");
  });

  it("파일 버전 사용 of a memo turned into a video drops the unsaved text, so a close leaves the video", async () => {
    const { backend, doc } = await opened("원래");
    type(doc, " 내 글");
    backend.data.memos.a.data = fakeFile("다른 앱");
    await doc.onOutside({ kind: "modified", id: "a" });
    const video = fakeFile(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]));
    backend.data.memos.a.data = video;
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(doc.problem).toBe("not-utf8");
    expect(doc.state).toBeNull();
    // The window close writes what the tab holds: the text the person chose to drop must not go.
    await doc.flush();
    expect(backend.data.memos.a.data).toEqual(video);
  });

  it("an outside removal raises the deleted banner and keeps the text", async () => {
    const { backend, doc } = await opened("남길 글");
    delete backend.data.memos.a;
    await doc.onOutside({ kind: "removed", id: "a", file: "a.md" });
    expect(doc.banner?.kind).toBe("deleted");
    expect(doc.banner?.text).toBe(DELETED_TEXT);
    expect(doc.banner?.actions.map((a) => a.label)).toEqual(["다시 저장"]);
    expect(doc.state!.doc.toString()).toBe("남길 글");
    // Nothing is unsaved, yet 다시 저장 writes: the file is what is missing.
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(backend.memoTextByFile("a.md")).toBe("남길 글");
    expect(doc.info.id).not.toBe("a");
    expect(doc.notice).toBe(RECOVERED_NOTICE);
    expect(doc.banner).toBeNull();
  });

  it("an outside rename updates the file name", async () => {
    const { backend, doc, changes } = await opened("회의", { file: "회의.md", autoTitle: true });
    Object.assign(backend.data.memos.a, { file: "회의록.md", autoTitle: false });
    await doc.onOutside({ kind: "renamed", id: "a", from: "회의.md", to: "회의록.md" });
    expect(doc.info.file).toBe("회의록.md");
    // Named by the person in Finder: tote stops naming it (as the index does).
    expect(doc.info.autoTitle).toBe(false);
    expect(doc.title).toBe("회의록");
    expect(changes).toContain("info");
  });
});

describe("ExternalDoc", () => {
  it("keeps a draft a second after typing and finds it again after a restart", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("echo hi\n") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    type(doc, "# 수정");
    expect(doc.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(backend.data.drafts["/x/a.sh"]).toBeDefined();

    const restarted = setup({ ...backend.data });
    const again = new ExternalDoc(restarted.host, "/x/a.sh");
    await again.ensureLoaded();
    expect(again.dirty).toBe(true);
    expect(again.state!.doc.toString()).toBe("echo hi\n# 수정");
    expect(again.notice).toBeNull();
  });

  it("a draft whose file changed on disk opens with the conflict banner", async () => {
    const seed = {
      files: { "/x/a.sh": fakeFile("v1") },
      drafts: { "/x/a.sh": { base: fakeFile("v0"), data: fakeFile("mine") } },
    };
    const { backend, host } = setup(seed);
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    expect(doc.state!.doc.toString()).toBe("mine");
    expect(doc.notice).toBeNull();
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.banner?.actions.map((a) => a.label)).toEqual([
      "파일 버전 사용",
      "내 변경 사항 사용",
    ]);
    // 파일 버전 사용: the disk's text, the draft gone.
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(doc.state!.doc.toString()).toBe("v1");
    expect(doc.dirty).toBe(false);
    expect(doc.banner).toBeNull();
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();

    // 내 변경 사항 사용: the edits stay unsaved, for ⌘S to write; nothing is written now.
    const other = setup(seed);
    const mine = new ExternalDoc(other.host, "/x/a.sh");
    await mine.ensureLoaded();
    mine.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(mine.banner).toBeNull();
    expect(mine.dirty).toBe(true);
    expect(other.backend.fileText("/x/a.sh")).toBe("v1");
    await mine.save();
    expect(other.backend.fileText("/x/a.sh")).toBe("mine");
  });

  it("an external file edited elsewhere while clean is reread, and a later draft is not a conflict", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    await doc.onOutside("modified");
    expect(doc.state!.doc.toString()).toBe("v2");
    expect(doc.dirty).toBe(false);
    expect(doc.banner).toBeNull();
    // The base moved with the reread: a draft made now is against v2.
    type(doc, "!");
    await vi.advanceTimersByTimeAsync(1000);
    const restarted = setup({ ...backend.data });
    const again = new ExternalDoc(restarted.host, "/x/a.sh");
    await again.ensureLoaded();
    expect(again.state!.doc.toString()).toBe("v2!");
    expect(again.banner).toBeNull();
  });

  it("an edited external file changed elsewhere raises the conflict banner; 내 변경 사항 사용 saves", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    type(doc, "!");
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    await doc.onOutside("modified");
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.state!.doc.toString()).toBe("v1!");
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(backend.fileText("/x/a.sh")).toBe("v1!");
    expect(doc.dirty).toBe(false);
    expect(doc.banner).toBeNull();
  });

  it("⌘S over another app's text the watcher has not reported asks instead of writing; 내 변경 사항 사용 writes", async () => {
    const { backend, host, changes } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    type(doc, "!");
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    expect(await doc.save()).toBe(false);
    expect(backend.fileText("/x/a.sh")).toBe("v2");
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.dirty).toBe(true);
    // Not a failed save.
    expect(doc.error).toBeNull();
    expect(changes).not.toContain("error");
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(backend.fileText("/x/a.sh")).toBe("v1!");
    expect(doc.banner).toBeNull();
    expect(doc.dirty).toBe(false);
    // 내 변경 사항 사용 was for that one write.
    type(doc, "!");
    backend.data.files["/x/a.sh"] = fakeFile("v3");
    expect(await doc.save()).toBe(false);
    expect(backend.fileText("/x/a.sh")).toBe("v3");
  });

  /** `v1` with `!` typed after it, its draft kept, and another app's `v2` asked about. */
  async function asked() {
    const ctx = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(ctx.host, "/x/a.sh");
    await doc.ensureLoaded();
    type(doc, "!");
    await vi.runAllTimersAsync();
    expect(ctx.backend.data.drafts["/x/a.sh"]).toBeDefined();
    ctx.backend.data.files["/x/a.sh"] = fakeFile("v2");
    await doc.onOutside("modified");
    return { ...ctx, doc };
  }

  /** The tab as the app finds it when it starts again with what `backend` holds now. */
  async function afterRestart(backend: FakeBackend) {
    const again = new ExternalDoc(setup({ ...backend.data }).host, "/x/a.sh");
    await again.ensureLoaded();
    return again;
  }

  it("⌘Z after 파일 버전 사용 brings the edits back unsaved, for ⌘S to write", async () => {
    const { backend, doc } = await asked();
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(textOf(doc)).toBe("v2");
    expect(doc.dirty).toBe(false);
    expect(doc.unwritten).toBe(false);
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();

    press(doc, undo);
    expect(textOf(doc)).toBe("v1!");
    expect(doc.dirty).toBe(true);
    await vi.runAllTimersAsync();
    expect(backend.fileText("/x/a.sh")).toBe("v2");
    expect(await doc.save()).toBe(true);
    expect(backend.fileText("/x/a.sh")).toBe("v1!");
    // What was typed before the choice is undone from there.
    press(doc, undo);
    expect(textOf(doc)).toBe("v1");
  });

  it("the edits ⌘Z brings back have their draft again at once, against the file as it was taken", async () => {
    const { backend, doc } = await asked();
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    press(doc, undo);
    // The app dies here, without a flush: the draft is not a second away as it is for typing.
    await vi.advanceTimersByTimeAsync(0);
    const again = await afterRestart(backend);
    expect(textOf(again)).toBe("v1!");
    expect(again.dirty).toBe(true);
    expect(again.banner).toBeNull();
    // Typing after that waits its second again.
    type(doc, "?");
    await vi.advanceTimersByTimeAsync(999);
    expect(textOf(await afterRestart(backend))).toBe("v1!");
    await vi.advanceTimersByTimeAsync(1);
    expect(textOf(await afterRestart(backend))).toBe("v1!?");
  });

  it("⌘S of the edits ⌘Z brought back asks when the file has changed again since", async () => {
    const { backend, doc } = await asked();
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    backend.data.files["/x/a.sh"] = fakeFile("v3");
    press(doc, undo);
    expect(await doc.save()).toBe(false);
    expect(backend.fileText("/x/a.sh")).toBe("v3");
    expect(doc.banner?.kind).toBe("conflict");
    expect(textOf(doc)).toBe("v1!");
  });

  it("text typed while 파일 버전 사용 reads the file leaves no mark and no draft, and ⌘Z has it", async () => {
    const { backend, doc } = await asked();
    const release = slowRead(backend, "readExternal");
    doc.banner!.actions[0].run();
    await vi.advanceTimersByTimeAsync(0);
    type(doc, "?");
    // Long enough for the typed text's draft to be written under the read.
    await vi.advanceTimersByTimeAsync(1500);
    release();
    await vi.runAllTimersAsync();
    expect(textOf(doc)).toBe("v2");
    expect(doc.dirty).toBe(false);
    expect(doc.unwritten).toBe(false);
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();
    press(doc, undo);
    expect(textOf(doc)).toBe("v1!?");
    await vi.runAllTimersAsync();
    // Its draft is measured against the file that was taken: nothing to ask after a restart.
    const again = await afterRestart(backend);
    expect(textOf(again)).toBe("v1!?");
    expect(again.banner).toBeNull();
  });

  it("⌘Z after 파일 버전 사용 over a restored draft brings the draft's text back", async () => {
    const { host } = setup({
      files: { "/x/a.sh": fakeFile("v1") },
      drafts: { "/x/a.sh": { base: fakeFile("v0"), data: fakeFile("mine") } },
    });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(textOf(doc)).toBe("v1");
    press(doc, undo);
    expect(textOf(doc)).toBe("mine");
    expect(doc.dirty).toBe(true);
  });

  it("quiet rereads after 파일 버전 사용 keep the replaced edits one ⌘Z away", async () => {
    const { backend, doc } = await asked();
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    for (const text of ["v3", "v4"]) {
      backend.data.files["/x/a.sh"] = fakeFile(text);
      await doc.onOutside("modified");
    }
    expect(textOf(doc)).toBe("v4");
    expect(doc.dirty).toBe(false);
    press(doc, undo);
    expect(textOf(doc)).toBe("v1!");
    expect(doc.dirty).toBe(true);
    await vi.runAllTimersAsync();
    const again = await afterRestart(backend);
    expect(textOf(again)).toBe("v1!");
    expect(again.banner).toBeNull();
  });

  it("⌘Z after 내 변경 사항 사용 goes to the text it went over, unsaved, then back to mine", async () => {
    const { backend, doc } = await asked();
    const saves = vi.spyOn(backend, "saveExternal");
    const drafts = vi.spyOn(backend, "keepExternalDraft");
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(textOf(doc)).toBe("v1!");
    expect(doc.dirty).toBe(false);
    expect(saves).toHaveBeenCalledTimes(1);
    expect(drafts).not.toHaveBeenCalled();
    expect(backend.fileText("/x/a.sh")).toBe("v1!");

    press(doc, undo);
    expect(textOf(doc)).toBe("v2");
    expect(doc.dirty).toBe(true);
    await vi.runAllTimersAsync();
    expect(backend.fileText("/x/a.sh")).toBe("v1!");
    expect(undone(doc)).toEqual(["v1!", "v1"]);
  });

  it("내 변경 사항 사용 of an external file asks again when it changes between its read and its write", async () => {
    const { backend, host, doc } = await asked();
    host.settle = async () => {
      backend.data.files["/x/a.sh"] = fakeFile("v3");
      host.settle = async () => {};
    };
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(backend.fileText("/x/a.sh")).toBe("v3");
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.dirty).toBe(true);
    // The edits are kept meanwhile, as after any ⌘S that did not write.
    expect(backend.data.drafts["/x/a.sh"]).toBeDefined();
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(backend.fileText("/x/a.sh")).toBe("v1!");
    expect(doc.banner).toBeNull();
    expect(undone(doc).slice(0, 2)).toEqual(["v3", "v1!"]);
  });

  it("내 변경 사항 사용 picked again after its write failed puts no second step in", async () => {
    const { backend, doc } = await asked();
    vi.spyOn(backend, "saveExternal").mockRejectedValueOnce(new Error("locked"));
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(backend.fileText("/x/a.sh")).toBe("v2");
    expect(doc.banner?.kind).toBe("conflict");
    expect(await doc.save()).toBe(true);
    expect(backend.fileText("/x/a.sh")).toBe("v1!");
    expect(undone(doc)).toEqual(["v2", "v1!", "v1"]);
  });

  it("⌘Z after 내 변경 사항 사용 over a restored draft has the file's text, which ⌘S goes over", async () => {
    const { backend, host } = setup({
      files: { "/x/a.sh": fakeFile("v1") },
      drafts: { "/x/a.sh": { base: fakeFile("v0"), data: fakeFile("mine") } },
    });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(await doc.save()).toBe(true);
    expect(backend.fileText("/x/a.sh")).toBe("mine");
    expect(undone(doc)).toEqual(["v1", "mine"]);
  });

  it.each(["a video", "too large", "gone"])(
    "내 변경 사항 사용 over an external file that is %s writes as before, with nothing for ⌘Z",
    async (what) => {
      const { backend, doc } = await asked();
      const read = vi.spyOn(backend, "readExternal");
      if (what === "a video") backend.data.files["/x/a.sh"] = fakeFile(VIDEO);
      if (what === "gone") delete backend.data.files["/x/a.sh"];
      if (what === "too large") {
        const real = backend.openExternal.bind(backend);
        vi.spyOn(backend, "openExternal").mockImplementation(async (path) => ({
          ...(await real(path)),
          size: MAX_EDITOR_BYTES + 1,
        }));
      }
      doc.banner!.actions[1].run();
      await vi.runAllTimersAsync();
      if (what !== "a video") expect(read).not.toHaveBeenCalled();
      expect(backend.fileText("/x/a.sh")).toBe("v1!");
      expect(doc.banner).toBeNull();
      expect(doc.dirty).toBe(false);
      expect(undone(doc)).toEqual(["v1"]);
    },
  );

  it("「비교…」 of an external file leaves its draft and what it is measured against alone", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    type(doc, "!");
    // The draft is still a second away.
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    await doc.onOutside("modified");
    const shown = (await doc.compared())!;
    expect([shown.mine, shown.theirs.text]).toEqual(["v1!", "v2"]);
    expect(doc.dirty).toBe(true);
    // Started again without an answer, the app asks again: seeing a text is not picking it.
    const again = await afterRestart(backend);
    expect(textOf(again)).toBe("v1!");
    expect(again.banner?.kind).toBe("conflict");
  });

  it.each(["disk", "mine"] as const)(
    "the answer %s from 「비교…」 of an external file is not given over a text that was not shown",
    async (pick) => {
      const { backend, doc } = await asked();
      const shown = (await doc.compared())!;
      backend.data.files["/x/a.sh"] = fakeFile("v3");
      expect(await doc.answer(pick, shown.theirs)).toBe(false);
      await vi.runAllTimersAsync();
      expect(backend.fileText("/x/a.sh")).toBe("v3");
      expect(textOf(doc)).toBe("v1!");
      expect(doc.dirty).toBe(true);
      expect(doc.banner?.kind).toBe("conflict");
      // The edits are still in their draft, and a restart asks.
      const again = await afterRestart(backend);
      expect(textOf(again)).toBe("v1!");
      expect(again.banner?.kind).toBe("conflict");

      const now = (await doc.compared())!;
      expect(now.theirs.text).toBe("v3");
      expect(await doc.answer(pick, now.theirs)).toBe(true);
      expect(doc.banner).toBeNull();
      expect(doc.dirty).toBe(false);
      expect(backend.fileText("/x/a.sh")).toBe(pick === "disk" ? "v3" : "v1!");
      press(doc, undo);
      expect(textOf(doc)).toBe(pick === "disk" ? "v1!" : "v3");
    },
  );

  it("파일 버전 사용 from 「비교…」 keeps the edits when the file changes as it is taken", async () => {
    const { backend, doc } = await asked();
    const shown = (await doc.compared())!;
    // After the look that finds it unchanged, and before the read that is taken.
    const discard = backend.discardExternalDraft.bind(backend);
    vi.spyOn(backend, "discardExternalDraft").mockImplementationOnce(async (path) => {
      await discard(path);
      backend.data.files["/x/a.sh"] = fakeFile("v3");
    });
    expect(await doc.answer("disk", shown.theirs)).toBe(false);
    expect(textOf(doc)).toBe("v1!");
    expect(doc.dirty).toBe(true);
    expect(doc.banner?.kind).toBe("conflict");
    await vi.runAllTimersAsync();
    expect(textOf(await afterRestart(backend))).toBe("v1!");
  });

  it.each([
    ["the file cannot be read", "readExternal"],
    ["the draft cannot be dropped", "discardExternalDraft"],
  ] as const)("파일 버전 사용 leaves the edits as they were when %s", async (_why, call) => {
    const { backend, doc, changes } = await asked();
    vi.spyOn(backend, call).mockRejectedValueOnce(new Error("locked"));
    doc.banner!.actions[0].run();
    // The app dies here, without a flush: the draft is there again at once, and its question too.
    await vi.advanceTimersByTimeAsync(0);
    expect(changes).toContain("error");
    const again = await afterRestart(backend);
    expect(textOf(again)).toBe("v1!");
    expect(again.dirty).toBe(true);
    expect(again.banner?.kind).toBe("conflict");

    expect(textOf(doc)).toBe("v1!");
    expect(doc.dirty).toBe(true);
    expect(doc.banner?.kind).toBe("conflict");
    // Not closed without a question.
    const ask = vi.fn(async () => "cancel" as const);
    expect(await doc.close(ask)).toBe(false);
    expect(ask).toHaveBeenCalledOnce();
    // Picked again once the file can be read, it is taken, with the edits one ⌘Z away.
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(textOf(doc)).toBe("v2");
    expect(doc.dirty).toBe(false);
    expect(doc.banner).toBeNull();
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();
    press(doc, undo);
    expect(textOf(doc)).toBe("v1!");
  });

  it("a write 「비교…」 asked for that fails is reported, not taken for a changed file", async () => {
    const { backend, doc, changes } = await asked();
    const shown = (await doc.compared())!;
    vi.spyOn(backend, "saveExternal").mockRejectedValueOnce(new Error("locked"));
    expect(await doc.answer("mine", shown.theirs)).toBe(true);
    expect(changes).toContain("error");
    expect(doc.banner?.kind).toBe("conflict");
    expect(doc.dirty).toBe(true);
  });

  it("내 변경 사항 사용 from 「비교…」 of a restored draft writes nothing, as its button does", async () => {
    const { backend, host } = setup({
      files: { "/x/a.sh": fakeFile("v1") },
      drafts: { "/x/a.sh": { base: fakeFile("v0"), data: fakeFile("mine") } },
    });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    const shown = (await doc.compared())!;
    expect(await doc.answer("mine", shown.theirs)).toBe(true);
    expect(backend.fileText("/x/a.sh")).toBe("v1");
    expect(doc.dirty).toBe(true);
    expect(doc.banner).toBeNull();
    expect((await afterRestart(backend)).banner).toBeNull();
  });

  it("내 변경 사항 사용 picked for a restored draft is about the file as it was then, not a later change", async () => {
    const seed = {
      files: { "/x/a.sh": fakeFile("v1") },
      drafts: { "/x/a.sh": { base: fakeFile("v0"), data: fakeFile("mine") } },
    };
    // Another app writes again after the choice, and the watcher has not said so by the ⌘S.
    const { backend, host } = setup(seed);
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    doc.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(doc.banner).toBeNull();
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    expect(await doc.save()).toBe(false);
    expect(backend.fileText("/x/a.sh")).toBe("v2");
    expect(doc.banner?.kind).toBe("conflict");

    // The file as it was when the choice was made is written over, as chosen.
    const same = setup(seed);
    const kept = new ExternalDoc(same.host, "/x/a.sh");
    await kept.ensureLoaded();
    kept.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    expect(await kept.save()).toBe(true);
    expect(same.backend.fileText("/x/a.sh")).toBe("mine");

    // The choice is kept with the draft: after a restart there is nothing to ask again.
    const unsaved = setup(seed);
    const before = new ExternalDoc(unsaved.host, "/x/a.sh");
    await before.ensureLoaded();
    before.banner!.actions[1].run();
    await vi.runAllTimersAsync();
    const restarted = setup({ ...unsaved.backend.data });
    const again = new ExternalDoc(restarted.host, "/x/a.sh");
    await again.ensureLoaded();
    expect(again.state!.doc.toString()).toBe("mine");
    expect(again.banner).toBeNull();
    expect(again.dirty).toBe(true);
  });

  it("a ⌘S that did not write leaves the edits their draft, whether it was refused or failed", async () => {
    const draft = (backend: FakeBackend) => {
      const kept = backend.data.drafts["/x/a.sh"];
      return kept ? new TextDecoder().decode(fromBase64(kept.data)) : null;
    };
    // Refused: typed and saved within the draft's second, over another app's text.
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    type(doc, "!");
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    expect(await doc.save()).toBe(false);
    // The app quits: the edits are in no file, and the draft is what keeps them.
    expect(doc.unwritten).toBe(true);
    await doc.flush();
    expect(draft(backend)).toBe("v1!");

    // Failed: the file could not be written.
    const other = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const failing = new ExternalDoc(other.host, "/x/a.sh");
    await failing.ensureLoaded();
    type(failing, "!");
    vi.spyOn(other.backend, "saveExternal").mockRejectedValue(new Error("locked"));
    expect(await failing.save()).toBe(false);
    await failing.flush();
    expect(draft(other.backend)).toBe("v1!");
  });

  it("⌘S with the conflict banner in sight is the answer 내 변경 사항 사용", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    type(doc, "!");
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    await doc.onOutside("modified");
    expect(doc.banner?.kind).toBe("conflict");
    expect(await doc.save()).toBe(true);
    expect(backend.fileText("/x/a.sh")).toBe("v1!");
    expect(doc.banner).toBeNull();
  });

  it("⌘S pressed while a reread is out waits, and does not write over what the reread found", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    const real = backend.readExternal.bind(backend);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(backend, "readExternal").mockImplementationOnce(async (path) => {
      const bytes = await real(path);
      await held;
      return bytes;
    });
    backend.data.files["/x/a.sh"] = fakeFile("v2");
    const heard = doc.onOutside("modified");
    type(doc, "!");
    const saving = doc.save();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.fileText("/x/a.sh")).toBe("v2");
    release();
    await heard;
    expect(await saving).toBe(false);
    expect(backend.fileText("/x/a.sh")).toBe("v2");
    expect(doc.state!.doc.toString()).toBe("v1!");
    expect(doc.banner?.kind).toBe("conflict");
  });

  it("an external file removed elsewhere raises the deleted banner; 다시 저장 writes it back", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    delete backend.data.files["/x/a.sh"];
    await doc.onOutside("removed");
    expect(doc.banner?.kind).toBe("deleted");
    expect(doc.state!.doc.toString()).toBe("v1");
    doc.banner!.actions[0].run();
    await vi.runAllTimersAsync();
    expect(backend.fileText("/x/a.sh")).toBe("v1");
    expect(doc.banner).toBeNull();
  });

  it("watches the file while its tab is open", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("v1") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    await vi.runAllTimersAsync();
    expect(backend.data.watched).toEqual({ "/x/a.sh": 1 });
    // Reading again (텍스트로 열기) does not watch twice.
    await doc.openAsText();
    await vi.runAllTimersAsync();
    expect(backend.data.watched).toEqual({ "/x/a.sh": 1 });
    expect(await doc.close(async () => "cancel")).toBe(true);
    await vi.runAllTimersAsync();
    expect(backend.data.watched).toEqual({});
  });

  it("a_draft_equal_to_the_disk_opens_clean", async () => {
    // ⌘S wrote the file but deleting the draft failed: the draft keeps the old base yet holds
    // exactly what is on disk now.
    const { backend, host } = setup({
      files: { "/x/a.sh": fakeFile("saved") },
      drafts: { "/x/a.sh": { base: fakeFile("old"), data: fakeFile("saved") } },
    });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    expect(doc.state!.doc.toString()).toBe("saved");
    expect(doc.dirty).toBe(false);
    expect(doc.notice).toBeNull();
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();

    // The base was re-anchored on the disk: editing again and restarting is not "disk changed".
    type(doc, "!");
    await vi.advanceTimersByTimeAsync(1000);
    const restarted = setup({ ...backend.data });
    const again = new ExternalDoc(restarted.host, "/x/a.sh");
    await again.ensureLoaded();
    expect(again.state!.doc.toString()).toBe("saved!");
    expect(again.notice).toBeNull();
  });

  it("a_failing_draft_cleanup_still_opens_the_draft", async () => {
    const { backend, host } = setup({
      files: { "/x/a.sh": fakeFile("saved") },
      drafts: { "/x/a.sh": { base: fakeFile("old"), data: fakeFile("saved") } },
    });
    backend.discardExternalDraft = async () => {
      throw new Error("disk is read-only");
    };
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    expect(doc.problem).toBeNull();
    expect(doc.state!.doc.toString()).toBe("saved");
    expect(doc.dirty).toBe(true);
  });

  it("a draft that failed to be kept is kept again when the window closes", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("echo hi\n") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    const keep = backend.keepExternalDraft.bind(backend);
    let broken = true;
    vi.spyOn(backend, "keepExternalDraft").mockImplementation((path, bytes) =>
      broken ? Promise.reject(new Error("no space")) : keep(path, bytes),
    );
    type(doc, "# 수정");
    await vi.advanceTimersByTimeAsync(1000);
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();
    broken = false;
    await doc.leave();
    expect(backend.data.drafts["/x/a.sh"]).toBeDefined();
  });

  it("a draft that failed to be kept is tried again after SAVE_RETRY_MS", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("echo hi\n") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    const keep = backend.keepExternalDraft.bind(backend);
    let broken = true;
    vi.spyOn(backend, "keepExternalDraft").mockImplementation((path, bytes) =>
      broken ? Promise.reject(new Error("no space")) : keep(path, bytes),
    );
    type(doc, "# 수정");
    await vi.advanceTimersByTimeAsync(1000);
    expect(doc.saveFailed).toBe(true);
    broken = false;
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS);
    expect(doc.saveFailed).toBe(false);
    expect(backend.data.drafts["/x/a.sh"]).toBeDefined();
  });

  it("a draft kept on the second try takes the failure it reported with it", async () => {
    const { backend, host, changes } = setup({ files: { "/x/a.sh": fakeFile("echo hi\n") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    const keep = backend.keepExternalDraft.bind(backend);
    let broken = true;
    vi.spyOn(backend, "keepExternalDraft").mockImplementation((path, bytes) =>
      broken ? Promise.reject(new Error("no space")) : keep(path, bytes),
    );
    type(doc, "# 수정");
    await vi.advanceTimersByTimeAsync(1000);
    expect(doc.saveFailed).toBe(true);
    expect(doc.error).not.toBeNull();
    broken = false;
    changes.length = 0;
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MS);
    expect(doc.saveFailed).toBe(false);
    expect(doc.error).toBeNull();
    expect(changes).toContain("recovered");
  });

  it("⌘S writes the file, drops the draft and clears the mark", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("old") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    type(doc, " new");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await doc.save()).toBe(true);
    expect(backend.fileText("/x/a.sh")).toBe("old new");
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();
    expect(doc.dirty).toBe(false);
  });

  it("asks before closing with unsaved edits, and discarding leaves the file alone", async () => {
    const { backend, host } = setup({ files: { "/x/a.sh": fakeFile("old") } });
    const doc = new ExternalDoc(host, "/x/a.sh");
    await doc.ensureLoaded();
    const ask = vi.fn(async () => "cancel" as const);
    expect(await doc.close(ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    type(doc, "!");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await doc.close(async () => "cancel")).toBe(false);
    expect(await doc.close(async () => "discard")).toBe(true);
    expect(backend.data.drafts["/x/a.sh"]).toBeUndefined();
    expect(backend.fileText("/x/a.sh")).toBe("old");
  });

  it("opens a path that does not exist yet and creates it on ⌘S", async () => {
    const { backend, host } = setup();
    const doc = new ExternalDoc(host, "/x/new.txt");
    await doc.ensureLoaded();
    expect(doc.state!.doc.toString()).toBe("");
    type(doc, "처음");
    await doc.save();
    expect(backend.fileText("/x/new.txt")).toBe("처음");
  });

  it("stays open when it was edited while its edits were discarded", async () => {
    const { backend, host } = setup({ files: { "/a.txt": fakeFile("가") } });
    const doc = new ExternalDoc(host, "/a.txt");
    await doc.ensureLoaded();
    type(doc, "나");
    const real = backend.discardExternalDraft.bind(backend);
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    vi.spyOn(backend, "discardExternalDraft").mockImplementation(async (path) => {
      await gate;
      return real(path);
    });
    const closing = doc.close(async () => "discard");
    await vi.advanceTimersByTimeAsync(0);
    type(doc, "다");
    go();
    expect(await closing).toBe(false);
    expect(doc.modified).toBe(true);
  });
});

describe("importExternal", () => {
  it("copies the edited text into a memo that takes over the tab", async () => {
    const { backend, host } = setup({ files: { "/x/deploy.sh": fakeFile("echo hi\n") } });
    const ext = new ExternalDoc(host, "/x/deploy.sh");
    await ext.ensureLoaded();
    type(ext, "echo more\n");
    await vi.advanceTimersByTimeAsync(1000);
    const memo = await importExternal(ext, host);
    expect(memo.info).toMatchObject({ file: "deploy.sh", autoTitle: false });
    expect(memo.state!.doc.toString()).toBe("echo hi\necho more\n");
    expect(backend.memoText(memo.info.id)).toBe("echo hi\necho more\n");
    expect(backend.fileText("/x/deploy.sh")).toBe("echo hi\n");
    expect(backend.data.drafts["/x/deploy.sh"]).toBeUndefined();
  });

  it("takes the text it sent, whatever the tab comes to hold while the import is on its way", async () => {
    const { backend, host } = setup({ files: { "/x/deploy.sh": fakeFile("echo hi\n") } });
    const ext = new ExternalDoc(host, "/x/deploy.sh");
    await ext.ensureLoaded();
    const importMemo = backend.importMemo.bind(backend);
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    backend.importMemo = async (name, bytes) => {
      const info = await importMemo(name, bytes);
      await held;
      return info;
    };
    const importing = importExternal(ext, host);
    type(ext, "echo more\n");
    answer();
    const memo = await importing;
    // The memo counts its text as saved: it must be the text its file holds.
    expect(memo.unwritten).toBe(false);
    expect(memo.state!.doc.toString()).toBe("echo hi\n");
    expect(backend.memoText(memo.info.id)).toBe("echo hi\n");
    expect(backend.data.drafts["/x/deploy.sh"]).toBeUndefined();
  });

  it("puts the memo in the tab's place before it takes the text", async () => {
    const { host } = setup({ files: { "/x/deploy.sh": fakeFile("echo hi\n") } });
    const ext = new ExternalDoc(host, "/x/deploy.sh");
    await ext.ensureLoaded();
    let placedWithText: boolean | null = null;
    const memo = await importExternal(ext, host, (placed) => {
      placedWithText = placed.state !== null;
    });
    expect(placedWithText).toBe(false);
    expect(memo.state!.doc.toString()).toBe("echo hi\n");
  });

  it("carries the language picked for the file over to the memo", async () => {
    const { backend, host } = setup({ files: { "/x/notes": fakeFile("select 1") } });
    const ext = new ExternalDoc(host, "/x/notes");
    await ext.ensureLoaded();
    await ext.changeLanguage(fakeLanguages.find((l) => l.id === "sql")!);
    const memo = await importExternal(ext, host);
    expect(memo.info).toMatchObject({ file: "notes.sql", language: "sql", autoTitle: false });
    expect(memo.language).toBe("sql");
    expect(backend.data.memos[memo.info.id].language).toBe("sql");
    expect(backend.memoText(memo.info.id)).toBe("select 1");
  });

  it("stands when the language cannot be carried over, and says why", async () => {
    const { backend, host } = setup({ files: { "/x/notes": fakeFile("select 1") } });
    const ext = new ExternalDoc(host, "/x/notes");
    await ext.ensureLoaded();
    await ext.changeLanguage(fakeLanguages.find((l) => l.id === "sql")!);
    backend.setMemoLanguage = async () => {
      throw new BackendError("io", "disk full");
    };
    const memo = await importExternal(ext, host);
    expect(memo.info.file).toBe("notes");
    expect(memo.error).toBeInstanceOf(BackendError);
    expect(backend.memoText(memo.info.id)).toBe("select 1");
    expect(backend.data.drafts["/x/notes"]).toBeUndefined();
  });
});
