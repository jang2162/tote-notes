import { isolateHistory } from "@codemirror/commands";
import {
  EditorState,
  type EditorSelection,
  type Extension,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import {
  errorCode,
  type Backend,
  type ExternalState,
  type FileSource,
  type LanguageInfo,
  type MemoInfo,
  type TabRef,
  type TrashedInfo,
  type WorkspaceChange,
} from "../backend/types";
import {
  decodeText,
  editorText,
  encodeText,
  longestLine,
  type DecodedText,
  type Eol,
} from "../core/codec";
import { detectLanguage } from "../core/language";
import { basename, splitName } from "../core/names";
import type { WriteScheduler } from "../core/scheduler";
import { restoreSelection, type SelectionJSON, type ViewMode } from "../core/session";
import { memoTitle, titleLine } from "../core/title";
import type { LanguageData } from "../editor/language-config";
import { historyThrough } from "../editor/history";
import { carrySearch } from "../editor/search-bar";
import type { BannerAction, BannerState } from "../ui/banner";
import { deletedLabel } from "../ui/trash-list";

// Spec 「저장」·「크기별 단계」.
export const MEMO_SAVE_DELAY_MS = 500;
export const LARGE_MEMO_SAVE_DELAY_MS = 3000;
/** The spec's 1 MB, measured in UTF-16 units: counting UTF-8 bytes on every keystroke would cost
 * what the longer delay saves. */
export const LARGE_MEMO_CHARS = 1_000_000;
export const DRAFT_DELAY_MS = 1000;
/** Spec 「오류 처리」: a failed save keeps the text in memory and tries again this often. */
export const SAVE_RETRY_MS = 5000;
/** Bigger files open in the large text viewer instead of loading into the editor.
 * Same value as `MAX_EDITOR_BYTES` in src-tauri/src/persist/external.rs. */
export const MAX_EDITOR_BYTES = 100 * 1024 * 1024;
/** A line longer than this sends the file to the large text viewer (spec 「크기별 단계」).
 * Measured with `pnpm measure:long-line` (keydown → next frame, p95 against a 253-line
 * baseline, headless WebKit): the largest ladder step within one frame of the baseline in two
 * runs, and the smaller of the two formats' values (`code.ts` 5,000,000, `note.md` 200,000; both
 * measured by the pre-registered procedure, see the measurement report). Re-measure after changing the editor's extensions. */
export const LONG_LINE_LIMIT = 200_000;
/** Soft wrap stays off above this line length (the same limit highlighting uses), whatever the
 * wrap setting says: wrapping one huge line costs seconds. */
export const WRAP_LIMIT = 20_000;

export const RECOVERED_NOTICE = "원래 파일이 없어 새 메모로 저장했습니다";
// Spec 「외부 변경」.
export const CONFLICT_TEXT = "다른 앱에서 이 파일을 변경했습니다. 사용할 버전을 선택하세요.";
export const DELETED_TEXT = "파일이 삭제되었습니다. 계속 작성하려면 다시 저장하세요.";
export const COMPARE = "비교…";
export const DISK_VERSION = "파일 버전 사용";
export const MY_VERSION = "내 변경 사항 사용";
export const RESAVE = "다시 저장";
export const OPEN_ORIGINAL = "원래 메모 열기";
export const DISMISS = "닫기";
export const CHOOSE_VERSION_FIRST = "먼저 사용할 버전을 선택하세요";

/** The banner on the memo that took 「내 버전」 when a conflict was left open; `original` is the
 * name of the memo that kept the other app's text, `null` when it is not in the list. */
export function conflictKeptText(original: string | null): string {
  const where = original === null ? "원래 메모" : `원래 메모 ‘${original}’`;
  return `내 변경 사항을 새 메모로 저장했습니다. 다른 앱에서 변경한 내용은 ${where}에 있습니다.`;
}

/** `binary`: the kind (by file name) is not text, so the bytes were not read; `not-utf8`: they
 * were read as text and are not UTF-8 (or hold a NUL). */
export type Problem = "binary" | "not-utf8" | "too-large" | "long-line" | "missing" | "unreadable";
/** `reloaded`: the text was read again after another app changed the file, as a new state.
 * `recovered`: a failed write went through on a retry, so the error it reported is stale.
 * `theirs`: the file changed again while the conflict about it is open. */
export type Change =
  | "info"
  | "language"
  | "dirty"
  | "saved"
  | "deleted"
  | "notice"
  | "error"
  | "banner"
  | "reloaded"
  | "recovered"
  | "theirs";
export type CloseAsk = () => Promise<"save" | "discard" | "cancel">;

/** A side of a conflict: the file as it is, or the tab's text. */
export type Kept = "disk" | "mine";

/** What 「비교…」 shows: the two texts a conflict is about, lines apart as the editor has them. */
export interface Compared {
  mine: string;
  theirs: DecodedText;
  /** The file's line endings and BOM are what the tab writes. */
  sameFormat: boolean;
}

/** What a document needs from the window around it. */
export interface DocHost {
  backend: Backend;
  writes: WriteScheduler;
  /** The editor of the pane `doc` is in. It shows that pane's active tab's state, and its listener
   * calls `doc.update`. */
  viewOf(doc: Doc): Pick<EditorView, "state" | "dispatch">;
  /** Lands a syllable still being composed in `doc`, when the editor shows it. */
  settle(doc: Doc): Promise<void>;
  /** 「비교…」: shows the two texts of `doc`'s conflict and takes the answer. Absent where nothing
   * draws it. */
  compare?(doc: Doc): Promise<void>;
  /** Editor extensions for a state of `doc` holding `text`, including the listener that calls
   * `doc.update`. */
  extensions(doc: Doc, options: { wrapFits: boolean; text: string }): Extension[];
  /** The language-configuration data of `doc`'s language (`{}` when it has none). */
  languageConfig(lang: LanguageInfo | undefined): Promise<LanguageData>;
  languageOf(doc: Doc): LanguageInfo | undefined;
  /** Every language the registry knows, one per id (the picker's list). */
  languages(): LanguageInfo[];
  /** The listing's entry for memo `id`, if it has one. */
  memoInfo(id: string): MemoInfo | undefined;
  /** Opens memo `id` in a tab and shows it. */
  openMemo(id: string): void;
  /** Something the tab bar, memo list or status bar shows about `doc` changed. */
  changed(doc: Doc, change: Change): void;
}

/** The parts of a CodeMirror `ViewUpdate` a document reacts to. */
export interface DocUpdate {
  state: EditorState;
  startState: EditorState;
  docChanged: boolean;
  selectionSet: boolean;
}

/** A memo's tab title: Markdown memos drop `.md`; anything else keeps its extension. */
export function displayName(file: string): string {
  const { stem, ext } = splitName(file);
  return ext.toLowerCase() === "md" ? stem : file;
}

export function isBlank(text: Text): boolean {
  for (const iter = text.iter(); !iter.next().done;) {
    if (/\S/.test(iter.value)) return false;
  }
  return true;
}

const cursorLine = (state: EditorState) => state.doc.lineAt(state.selection.main.head).number;

/** The main cursor just left the title line (the first non-blank one): time for the title. */
export function leftTitleLine(update: DocUpdate): boolean {
  return (
    cursorLine(update.startState) === titleLine(update.startState.doc).number &&
    cursorLine(update.state) !== titleLine(update.state.doc).number
  );
}

/** The main cursor just left line 1, where a shebang sits: time for language detection. Not the
 * title moment — the title skips a shebang, so its line is further down. */
export function leftFirstLine(update: DocUpdate): boolean {
  return cursorLine(update.startState) === 1 && cursorLine(update.state) !== 1;
}

/** One tab's document. The editor view shows the active one; every document keeps its own
 * `EditorState`, so switching tabs keeps undo history, selection and scroll. */
export abstract class Doc {
  abstract readonly kind: "memo" | "external" | "trashed";
  /** Names the tab. A memo tab keeps it when its memo changes (save recovery, import). */
  readonly tabId = crypto.randomUUID();
  state: EditorState | null = null;
  problem: Problem | null = null;
  error: unknown = null;
  notice: string | null = null;
  /** Document position at the top of the viewport, kept in the session. */
  scrollAnchor = 0;
  /** Edit or preview; only Markdown tabs ever leave "edit" (Task 12). */
  mode: ViewMode = "edit";
  /** The language the person picked in the status bar (`null`: decided by the file name). A memo
   * mirrors `info.language`; an external file keeps it in the session. */
  language: string | null = null;
  /** Comment tokens, brackets and word characters of the language (its configuration file). */
  languageData: LanguageData = {};
  /** The session's selection, applied when the text first loads. */
  restoreSelection: SelectionJSON | undefined;
  /** 「텍스트로 열기」: read the bytes as text no matter what the kind says. */
  forceText = false;
  /** The last write of the tab's text failed: it is only in memory, and a retry is scheduled. */
  saveFailed = false;
  /** What the tab asks about its file (another app changed or deleted it); kept while the tab is
   * left and come back to. */
  banner: BannerState | null = null;
  /** The tab is closing or being torn off to a new window: no pane shows it (`Pane.show`), so no
   * key reaches a tab whose text is written for good. */
  leaving = false;
  /** The tab is gone (`end`). */
  private ended = false;
  protected eol: Eol = "\n";
  protected bom = false;
  private loading: Promise<void> | null = null;
  /** A read of the file after another app changed it, until the tab has taken its answer or asked
   * about it (`rereadThen`). */
  private rereading: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Set from the time 「파일 버전 사용」 was picked in this tab: the state whose text the file's took
   * the place of, and the text put in. */
  private taken: { from: EditorState; text: Text } | null = null;
  /** The other app's text 「내 변경 사항 사용」 has put into the undo history for the question that is
   * open: a second try of a write that failed must not put it in again. */
  private kept: Text | null = null;
  /** Counts `refreshLanguage` calls: only the latest one's answer is applied. */
  private languageRequest = 0;

  constructor(protected readonly host: DocHost) {}

  abstract get fileName(): string;
  /** The file a viewer reads; null for a tab no viewer can read (a trashed memo). */
  abstract get source(): FileSource | null;
  /** The tab's place among every window's tabs (`Backend.claimTabs`); null for a tab that holds
   * none (a trashed memo). */
  abstract get tabRef(): TabRef | null;
  abstract get title(): string;
  abstract get hint(): string;
  abstract get dirty(): boolean;
  /** Text typed since the last write that is still only in memory, waiting for its write. */
  abstract get unwritten(): boolean;
  /** The tab lost focus: write what is pending. */
  abstract leave(): Promise<void>;
  /** The window closes or the app quits: write everything, without asking. */
  abstract flush(): Promise<void>;
  /** The tab is closing; `false` keeps it open. */
  abstract close(ask: CloseAsk): Promise<boolean>;
  /** The tab is moving to another window, which reads it afresh: everything is written now.
   * `false` when something would stay behind — text not written, or a banner still asking about
   * the file — and the tab must stay. */
  abstract handOver(): Promise<boolean>;
  protected abstract read(): Promise<Uint8Array | Problem>;
  protected abstract edited(): void;
  /** The key of the tab's delayed writes in `DocHost.writes`. */
  protected abstract get writeKey(): string;
  protected loaded(): void {}

  get selectionJSON(): SelectionJSON | undefined {
    return this.state ? (this.state.selection.toJSON() as SelectionJSON) : this.restoreSelection;
  }

  /** Reads the file the first time the tab is shown (spec 「세션」 — lazy loading). */
  ensureLoaded(): Promise<void> {
    if (this.state || this.problem) return Promise.resolve();
    this.loading ??= this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  update(update: DocUpdate): void {
    this.state = update.state;
    if (update.docChanged && !this.ended) this.edited();
  }

  /** The tab is gone for good, closed or in another window, with everything written (`close`,
   * `handOver`): nothing of it is written from here on. The memo may be open again by now, and a
   * write left on a timer would go over its text. */
  end(): void {
    this.ended = true;
    this.cancelRetry();
    this.host.writes.cancel(this.writeKey);
  }

  /** Reloads the language-configuration data for the current language and tells the host, which
   * reconfigures the editor (comment tokens, brackets, highlighting). */
  async refreshLanguage(): Promise<void> {
    const request = ++this.languageRequest;
    const data = await this.host.languageConfig(this.host.languageOf(this));
    // Overtaken by a later change, whose answer may already be in: this one is for an old language.
    if (request !== this.languageRequest) return;
    this.languageData = data;
    this.host.changed(this, "language");
  }

  async openAsText(): Promise<void> {
    this.mode = "edit";
    this.forceText = true;
    this.problem = null;
    this.state = null;
    await this.ensureLoaded();
  }

  /** The language picked in the status bar. */
  abstract changeLanguage(lang: LanguageInfo): Promise<void>;

  protected encode(text: Text): Uint8Array {
    return encodeText(text.sliceString(0, text.length, this.eol), this.bom);
  }

  protected fail(error: unknown): void {
    this.error = error;
    this.host.changed(this, "error");
  }

  /** A write of the tab's text failed: the tab says so and `retry` runs again in SAVE_RETRY_MS. */
  protected failSave(error: unknown, key: string, retry: () => Promise<void>): void {
    this.saveFailed = true;
    this.retryLater(key, retry);
    this.fail(error);
  }

  /** The wait is a timer of its own, not the scheduler's delay: a flush runs what the key's slot
   * holds until it is empty, so a retry waiting there would run again at once — forever, while
   * the disk stays full. */
  protected retryLater(key: string, retry: () => Promise<void>): void {
    this.cancelRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.host.writes.schedule(key, 0, retry);
      void this.host.writes.flush(key);
    }, SAVE_RETRY_MS);
  }

  protected cancelRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** Nothing is left to write: the retry and the failed mark go. */
  protected clearSaveFailed(): void {
    this.cancelRetry();
    if (!this.saveFailed) return;
    this.saveFailed = false;
    this.host.changed(this, "dirty");
  }

  /** The state is built at once and the language data follows (the host swaps it in). */
  protected fetchLanguageData(): void {
    void this.refreshLanguage();
  }

  protected setBanner(banner: BannerState | null): void {
    this.banner = banner;
    this.host.changed(this, "banner");
  }

  /** The conflict banner: two answers, and a look at both texts before one is given. */
  protected conflictBanner(): void {
    if (this.conflicted) return this.host.changed(this, "theirs");
    this.kept = null;
    const { compare } = this.host;
    this.setBanner({
      kind: "conflict",
      text: CONFLICT_TEXT,
      actions: [
        ...(compare ? [this.action(COMPARE, () => compare.call(this.host, this))] : []),
        this.action(DISK_VERSION, () => this.answer("disk")),
        this.action(MY_VERSION, () => this.answer("mine")),
      ],
    });
  }

  /** Answers the conflict with one of its sides. `shown` is the file's text as the person saw it in
   * 「비교…」: when the file holds something else by now, or nothing the editor can show, nothing is
   * done and the answer is `false`. What goes or stays is then never a text they did not see. A
   * write that fails is reported as any is, and is no such `false`. */
  abstract answer(side: Kept, shown?: DecodedText): Promise<boolean>;

  /** The file's text; null when the editor could not show it, or it cannot be read. */
  protected abstract readTheirs(): Promise<DecodedText | null>;

  /** The banner asks which side to keep. */
  protected get conflicted(): boolean {
    return this.banner?.kind === "conflict";
  }

  /** What 「비교…」 shows now; null when the file has no text to show, or the tab no longer asks. */
  async compared(): Promise<Compared | null> {
    const theirs = await this.readTheirs();
    if (!theirs || !this.state || !this.conflicted) return null;
    return {
      mine: this.state.doc.toString(),
      theirs,
      sameFormat: theirs.eol === this.eol && theirs.bom === this.bom,
    };
  }

  protected deletedBanner(resave: () => Promise<unknown>): void {
    this.setBanner({ kind: "deleted", text: DELETED_TEXT, actions: [this.action(RESAVE, resave)] });
  }

  /** A banner button: the click does not wait, and a failure is reported like any other. */
  protected action(label: string, run: () => Promise<unknown>): BannerAction {
    return { label, run: () => void run().catch((error: unknown) => this.fail(error)) };
  }

  /** Builds the editor state for `text`, with the selection `select` gives for it or else the
   * session's. */
  protected setText(
    text: string,
    select?: (doc: Text) => EditorSelection,
    longest: number = longestLine(text),
  ): void {
    let state = EditorState.create({
      doc: text,
      extensions: this.host.extensions(this, { wrapFits: longest <= WRAP_LIMIT, text }),
    });
    const wanted = select
      ? select(state.doc)
      : this.restoreSelection && restoreSelection(this.restoreSelection, state.doc);
    if (wanted) state = state.update({ selection: wanted }).state;
    this.state = state;
  }

  /** The file as another app left it, with the selection kept (pulled in when the text got
   * shorter). A new state rather than a transaction: a reload is not an edit, so it is not
   * written back, and ⌘Z does not step into the text it replaced — but in a tab where 「파일 버전
   * 사용」 was picked (`take`). Called only when nothing is unsaved or the person gave it up, so the
   * undo history is all it drops. */
  protected reload(bytes: Uint8Array): void {
    const decoded = decodeText(bytes);
    const longest = decoded ? longestLine(decoded.text) : 0;
    if (!decoded || longest > LONG_LINE_LIMIT) {
      this.state = null;
      this.problem = decoded ? "long-line" : "not-utf8";
    } else {
      this.eol = decoded.eol;
      this.bom = decoded.bom;
      const old = this.state;
      const selection = old?.selection.toJSON() as SelectionJSON | undefined;
      this.setText(decoded.text, (doc) => restoreSelection(selection, doc), longest);
      if (old && this.state) {
        // The find bar stays open over the new text, with the search it had.
        const effects = carrySearch(old);
        if (this.taken) {
          // With nothing typed since, the new text takes the place of the last one in the same
          // step. An app that goes on saving would fill the history otherwise, and push the
          // person's own text out of its far end.
          const from = this.taken.text === old.doc ? this.taken.from : old;
          effects.push(historyThrough(from, [this.state.doc]));
          this.taken = { from, text: this.state.doc };
        }
        this.state = this.state.update({ effects }).state;
      }
      this.loaded();
    }
    this.host.changed(this, "reloaded");
  }

  /** 「파일 버전 사용」: `reload`, with the text it goes over one ⌘Z away, and what was typed before
   * that behind it. The rereads that follow keep them too: the app that changed the file may well
   * save again before the person thinks better of it. */
  protected take(bytes: Uint8Array): void {
    if (this.state) this.taken = { from: this.state, text: this.state.doc };
    this.reload(bytes);
  }

  /** 「내 변경 사항 사용」: `theirs`, which the tab's text goes over, becomes the undo step under it,
   * and the text on show stays as it is. ⌘Z then has the other app's text, which is in no file any
   * more, and the next ⌘Z the person's own. Only the history holds it: no write or title sees it. */
  protected keep(theirs: string): void {
    const start = this.state;
    if (!start) return;
    const text = start.toText(theirs);
    if (this.kept?.eq(text)) return;
    this.kept = text;
    const effects = historyThrough(start, [text, start.doc]);
    const view = this.host.viewOf(this);
    if (view.state === start) view.dispatch({ effects });
    else this.state = start.update({ effects }).state;
  }

  /** Runs `reread` — a read of the file and what the tab makes of the answer — as the one a save
   * waits for (`rereadSettled`). */
  protected async rereadThen(reread: () => Promise<void>): Promise<void> {
    const reading = reread();
    this.rereading = reading;
    try {
      await reading;
    } finally {
      if (this.rereading === reading) this.rereading = null;
    }
  }

  /** Resolves once no reread is out. The native side counts the editor as holding a file's text
   * from the moment it reads it, so a save sent before the tab has the answer would pass as an
   * edit of text the tab never showed, and write over it. A save waits here first. */
  protected async rereadSettled(): Promise<void> {
    while (this.rereading) await this.rereading.catch(() => {});
  }

  /** A read for `reload` was refused because the file is no longer text (`not-text`): the tab
   * shows that, as `reload` would have from the bytes. `false` for any other failure. */
  protected reloadRefused(error: unknown): boolean {
    if (errorCode(error) !== "not-text") return false;
    this.state = null;
    this.problem = "not-utf8";
    this.host.changed(this, "reloaded");
    return true;
  }

  /** A tab that could not show its text (not UTF-8, a line too long) reads the file again after
   * another app changed it: the change may have mended it. A tab never read stays unread. */
  protected async retryProblem(): Promise<void> {
    if (this.problem !== "not-utf8" && this.problem !== "long-line") return;
    this.problem = null;
    this.error = null;
    await this.ensureLoaded();
    this.host.changed(this, "reloaded");
  }

  private async load(): Promise<void> {
    let bytes: Uint8Array | Problem;
    try {
      bytes = await this.read();
    } catch (error) {
      const code = errorCode(error);
      // Told by its first bytes, without sending the rest: what `decodeText` would say below.
      if (code === "not-text") {
        this.problem = "not-utf8";
        return;
      }
      this.problem = code === "not-found" || code === "unknown-memo" ? "missing" : "unreadable";
      this.error = error;
      return;
    }
    if (typeof bytes === "string") {
      this.problem = bytes;
      return;
    }
    const decoded = decodeText(bytes);
    if (!decoded) {
      this.problem = "not-utf8";
      return;
    }
    const longest = longestLine(decoded.text);
    if (longest > LONG_LINE_LIMIT) {
      this.problem = "long-line";
      return;
    }
    this.eol = decoded.eol;
    this.bom = decoded.bom;
    // Not awaited: the configuration is a read of its own, and the tab would wait for it.
    this.fetchLanguageData();
    this.setText(decoded.text, undefined, longest);
    this.loaded();
  }
}

export class MemoDoc extends Doc {
  readonly kind = "memo" as const;
  private savedText: Text | null = null;
  /** Set from the time 「내 버전」 was saved as this memo until 「닫기」 on its note; `memoId` is the
   * memo that kept the other app's text. A question about the file takes the banner meanwhile and
   * the note comes back after it (`setBanner`). Ends with the tab: the session carries it, a
   * reopened memo has none. */
  conflictKept: { memoId: string } | null = null;
  /** The original's info when the listing did not have it, for raising the note again. */
  private keptKnown: MemoInfo | undefined;
  private retitling: Promise<void> | null = null;
  private detecting: Promise<void> | null = null;
  /** The person chose their text over a file that is gone or that the editor cannot show (`resave`,
   * `keepMine`): the next write goes over whatever the file holds — that one write. If it fails,
   * its retry is an ordinary save: the native side holds the file as it was at the choice
   * (`overwrite_memo`), so the retry still goes over that version and is refused once another app
   * has written again. */
  private overwrite = false;

  constructor(
    host: DocHost,
    public info: MemoInfo,
  ) {
    super(host);
    this.language = info.language ?? null;
  }

  get fileName() {
    return this.info.file;
  }
  get source(): FileSource {
    return { kind: "memo", id: this.info.id };
  }
  get tabRef(): TabRef {
    return { kind: "memo", id: this.info.id };
  }
  get title() {
    return displayName(this.info.file);
  }
  get hint() {
    return this.info.file;
  }
  /** Memos save themselves; their tab never carries the unsaved mark. */
  get dirty() {
    return false;
  }
  protected get writeKey() {
    return `${this.tabId}:save`;
  }

  /** The text as it stands, unsaved edits and all, encoded as a save writes it; `null` when it is
   * not open as text (not read yet, or shown by a viewer). */
  currentBytes(): Uint8Array | null {
    return this.state ? this.encode(this.state.doc) : null;
  }

  /** A memo created empty skips the read. */
  startEmpty(): void {
    this.fetchLanguageData();
    this.setText("");
    this.loaded();
  }

  /** Takes over text, selection and line format from the tab it replaces (an import), whose text
   * is exactly what the import wrote. */
  adopt(from: EditorState, format: { eol: Eol; bom: boolean }): void {
    this.eol = format.eol;
    this.bom = format.bom;
    this.fetchLanguageData();
    this.setText(from.doc.toString(), () => from.selection);
    this.loaded();
  }

  protected loaded(): void {
    this.savedText = this.state?.doc ?? null;
  }

  protected async read(): Promise<Uint8Array | Problem> {
    if (!this.forceText && this.info.kind !== "text") return "binary";
    if (this.info.size > MAX_EDITOR_BYTES) return "too-large";
    return this.host.backend.readMemo(this.info.id);
  }

  protected edited(): void {
    const large = (this.state?.doc.length ?? 0) > LARGE_MEMO_CHARS;
    this.host.writes.schedule(
      this.writeKey,
      large ? LARGE_MEMO_SAVE_DELAY_MS : MEMO_SAVE_DELAY_MS,
      () => this.save(),
    );
  }

  update(update: DocUpdate): void {
    super.update(update);
    if (!(update.docChanged || update.selectionSet)) return;
    if (leftTitleLine(update)) void this.retitle();
    if (leftFirstLine(update)) void this.detect();
  }

  async save(): Promise<void> {
    await this.rereadSettled();
    const text = this.state?.doc;
    // Undone back to what is saved: a failed save has nothing left to write.
    if (!text || text === this.savedText) return this.clearSaveFailed();
    // Writing now would answer the conflict banner for the person: the save waits for the choice
    // (or for the window to close, `flush`).
    if (this.conflicted) return;
    const retry = () => this.save();
    const overwrite = this.overwrite;
    this.overwrite = false;
    try {
      const bytes = this.encode(text);
      this.setInfo(await this.host.backend.writeMemo(this.info.id, bytes, overwrite));
    } catch (error) {
      const code = errorCode(error);
      if (code === "conflict") return this.saveRefused();
      if (code !== "unknown-memo") return this.failSave(error, this.writeKey, retry);
      // The file went away under us (renamed or deleted in Finder). Typed text must survive, so
      // it becomes a new memo instead of failing every save from here on.
      try {
        this.setInfo(await this.recover(this.encode(text)));
      } catch (again) {
        return this.failSave(again, this.writeKey, retry);
      }
      this.notice = RECOVERED_NOTICE;
      this.host.changed(this, "notice");
    }
    this.savedText = text;
    this.error = null;
    this.clearSaveFailed();
    // The file is there again.
    if (this.banner?.kind === "deleted") this.setBanner(null);
    this.host.changed(this, "saved");
  }

  /** The save was refused: the file holds another app's text, written since the tab last read or
   * wrote it and not reported by the watcher yet (spec 「외부 변경」). The banner asks, as it does
   * when the watcher is first. Not a failed save: nothing retries, and a failure this save was the
   * retry of goes with its message. */
  private saveRefused(): void {
    if (this.saveFailed) {
      this.error = null;
      this.clearSaveFailed();
      this.host.changed(this, "recovered");
    }
    this.conflictBanner();
  }

  /** One call per name, under the old name first: a create-then-write pair would leave an empty
   * memo behind whenever the write fails, and would turn `deploy.sh` into `untitled.md`. The
   * name is checked before anything is made, so an `invalid-name` try leaves nothing behind. The
   * fallbacks are for files tote cannot name itself (a `할 일?.md` made in Finder). */
  private async recover(bytes: Uint8Array): Promise<MemoInfo> {
    const { ext } = splitName(this.info.file);
    const names = [this.info.file, ext ? `untitled.${ext}` : "untitled", "untitled.md"];
    for (const [i, name] of names.entries()) {
      try {
        return await this.host.backend.importMemo(name, bytes);
      } catch (error) {
        if (errorCode(error) !== "invalid-name" || i === names.length - 1) throw error;
      }
    }
    throw new Error("unreachable");
  }

  /** A save that failed has left the scheduler's slot empty, so `flush` alone would write nothing
   * and the text typed since would be lost on close; one more try costs nothing when it is saved. */
  async saveNow(): Promise<void> {
    await this.host.writes.flush(this.writeKey);
    if (this.unsaved) {
      this.host.writes.schedule(this.writeKey, 0, () => this.save());
      await this.host.writes.flush(this.writeKey);
    }
  }

  /** 「다시 저장」: writes the text whatever tote last saved and whatever the file holds. The file is
   * gone, so text equal to the last save must still go, and must go over what is there by then. */
  async resave(): Promise<void> {
    this.savedText = null;
    this.overwrite = true;
    await this.saveNow();
  }

  private get unsaved(): boolean {
    return this.state !== null && this.state.doc !== this.savedText;
  }

  get unwritten(): boolean {
    return this.unsaved;
  }

  /** Another app changed the workspace (spec 「외부 변경」). A modification is read again when
   * nothing here is unsaved, and asked about when something is; a removal keeps the text and
   * offers to write it back; a rename only moves the name. */
  async onOutside(change: WorkspaceChange): Promise<void> {
    switch (change.kind) {
      case "modified":
        return this.outsideModified();
      case "removed":
        // Not read yet: there is no text to write back, and showing it says the file is missing.
        if (!this.state) return;
        // Nothing unsaved either: 「다시 저장」 must write all the same (`resave`).
        return this.deletedBanner(() => this.resave());
      case "renamed":
        // Named in Finder: tote stops naming it, as the index does.
        return this.setInfo({ ...this.info, file: change.to, autoTitle: false });
      case "added":
        return;
    }
  }

  private async outsideModified(): Promise<void> {
    // Not read yet, or not shown as text: it reads the file as it is when it is shown.
    if (!this.state) return this.retryProblem();
    if (this.unsaved) return this.conflictBanner();
    const shown = this.state.doc;
    return this.rereadThen(async () => {
      let bytes: Uint8Array | null = null;
      let refused: unknown = null;
      try {
        bytes = await this.host.backend.readMemo(this.info.id);
      } catch (error) {
        refused = error;
      }
      // Typed while it was read: that text must not be replaced, whatever the answer. Measured
      // against the text the read set out from, not `unsaved` — a save may have gone through
      // meanwhile and made the typed text the saved one.
      if (!this.state?.doc.eq(shown)) return this.conflictBanner();
      if (!bytes) return this.reloadRefused(refused) ? undefined : this.fail(refused);
      this.reload(bytes);
      // The kept-conflict banner is about another memo; only a question about this file is
      // answered.
      if (this.banner && this.banner.kind !== "info") this.setBanner(null);
    });
  }

  answer(side: Kept, shown?: DecodedText): Promise<boolean> {
    return side === "disk" ? this.takeDisk(shown) : this.keepMine(shown);
  }

  /** 「내 버전」: the unsaved text goes over the file's, which ⌘Z has from then on (`keep`). Having
   * been read, the file is held by the native side as it was then, so the save is an ordinary one:
   * refused, and asked about again, when the file has changed since. Text that cannot be shown is
   * written over whatever it is, and nothing keeps it. */
  private async keepMine(shown?: DecodedText): Promise<boolean> {
    // Pressed twice: the first press is the answer.
    if (!this.conflicted) return true;
    this.setBanner(null);
    await this.rereadThen(async () => {
      const theirs = await this.readTheirs();
      await this.host.settle(this);
      if (shown && !sameText(theirs, shown)) return this.conflictBanner();
      if (theirs === null) this.overwrite = true;
      else this.keep(theirs.text);
      this.savedText = null;
    });
    await this.saveNow();
    return !this.conflicted;
  }

  protected async readTheirs(): Promise<DecodedText | null> {
    const { size } = this.host.memoInfo(this.info.id) ?? this.info;
    if (size > MAX_EDITOR_BYTES) return null;
    try {
      return shownText(await this.host.backend.readMemo(this.info.id));
    } catch {
      return null;
    }
  }

  /** 「디스크 버전」: the unsaved text goes for the file's; ⌘Z brings it back (`take`). */
  private async takeDisk(shown?: DecodedText): Promise<boolean> {
    this.host.writes.cancel(this.writeKey);
    this.cancelRetry();
    let bytes: Uint8Array | null;
    try {
      bytes = await this.host.backend.readMemo(this.info.id);
    } catch (error) {
      if (shown) return false;
      if (!this.reloadRefused(error)) {
        this.fail(error);
        return true;
      }
      bytes = null;
    }
    if (bytes) {
      await this.host.settle(this);
      if (shown && !sameText(shownText(bytes), shown)) return false;
      this.take(bytes);
    }
    this.setBanner(null);
    this.clearSaveFailed();
    return true;
  }

  /** Where a search match is (`line` 0-based, `column` in characters): clamped to the end of the
   * line, or of the text, if they are shorter now than when the search read the file. The search
   * counts characters and CodeMirror UTF-16 units — the same in the BMP, Hangul included; each
   * emoji or other astral character before the match puts this one short. */
  positionOf(line: number, column: number): number {
    const text = this.state?.doc;
    if (!text) return 0;
    if (line >= text.lines) return text.length;
    const at = text.line(line + 1);
    return Math.min(at.from + column, at.to);
  }

  /** 「이 버전 복원」 (spec 「백업」 복원): the whole text becomes `text` in one transaction,
   * so one ⌘Z brings back what was there, and it saves as typing does. */
  restoreText(text: string): void {
    const start = this.state;
    if (!start) return;
    const spec: TransactionSpec = {
      changes: { from: 0, to: start.doc.length, insert: text },
      userEvent: "input.restore",
      selection: { anchor: 0 },
      // An undo step of its own: typing just before or after must not join it.
      annotations: isolateHistory.of("full"),
    };
    const view = this.host.viewOf(this);
    if (view.state === start) {
      view.dispatch(spec);
      return;
    }
    const tr = start.update(spec);
    this.update({ state: tr.state, startState: start, docChanged: true, selectionSet: true });
  }

  /** Applies the automatic title (spec 「제목 자동 생성」). Cheap to call often: the backend is
   * asked only when the title differs from the file name. */
  retitle(): Promise<void> {
    if (!this.info.autoTitle || !this.state) return Promise.resolve();
    const stem = memoTitle(this.state.doc);
    if (stem === splitName(this.info.file).stem) return Promise.resolve();
    this.retitling ??= this.host.backend
      .retitleMemo(this.info.id, stem)
      .then(
        (info) => this.setInfo(info),
        (error: unknown) => this.fail(error),
      )
      .finally(() => {
        this.retitling = null;
      });
    return this.retitling;
  }

  /** A name the person chose; automatic titles stop for this memo. */
  async rename(file: string): Promise<void> {
    await this.saveNow();
    this.setInfo(await this.host.backend.renameMemo(this.info.id, file));
  }

  /** Spec 「편집기」: the file takes the language's first extension, the index keeps the id. A
   * `detected` language leaves a memo the person named as it is (the backend checks: this tab may
   * not have heard of a rename another window made). */
  async changeLanguage(lang: LanguageInfo, detected = false): Promise<void> {
    await this.saveNow();
    const ext = lang.extensions[0] ?? splitName(this.info.file).ext;
    const info = await this.host.backend.setMemoLanguage(this.info.id, lang.id, ext, detected);
    // Through `setInfo`: a listing that set out before this answer must not undo it (`follow`).
    await (this.setInfo(info) ?? this.refreshLanguage());
  }

  /** Automatic detection (spec 「편집기」): only a `.md` memo without a language whose name tote
   * still gives (a name the person chose is not undone), only up and away from Markdown, when the
   * cursor leaves line 1 and when the tab is left. */
  private detect(): Promise<void> {
    this.detecting ??= this.runDetect().finally(() => {
      this.detecting = null;
    });
    return this.detecting;
  }

  private async runDetect(): Promise<void> {
    // A title rename in flight goes first: both move the file, and the later answer wins.
    await this.retitling;
    if (
      this.info.language ||
      !this.info.autoTitle ||
      splitName(this.info.file).ext.toLowerCase() !== "md" ||
      !this.state
    )
      return;
    const found = detectLanguage(this.state.doc, this.host.languages());
    if (!found || found.id === "markdown") return;
    try {
      await this.changeLanguage(found, true);
    } catch (error) {
      this.fail(error);
    }
  }

  async leave(): Promise<void> {
    await this.saveNow();
    await this.retitle();
    await this.detect();
  }

  /** The window closes or the app quits with a conflict nobody answered: neither side is dropped.
   * The file keeps the other app's text and 「내 버전」 becomes a new memo, as a save into a
   * vanished file does (`recover`) — one write, so the flush round stays quick. Also when the text
   * was undone back to the last save: the file no longer holds it. When the write fails the save
   * counts as failed, which makes the quit ask first. The conflict may be met only here, by the
   * save this starts with (`saveRefused`). */
  async flush(): Promise<void> {
    await this.saveNow();
    if (this.conflicted && this.state) {
      const text = this.state.doc;
      const original = this.info;
      try {
        this.setInfo(await this.recover(this.encode(text)));
      } catch (error) {
        return this.failSave(error, this.writeKey, () => this.save());
      }
      this.savedText = text;
      this.keepConflict(original.id, original);
      this.clearSaveFailed();
      // Typed while the new memo was made.
      await this.saveNow();
    }
    await this.retitle();
    await this.detect();
  }

  /** The info banner of a kept conflict. `known` names the original when the listing does not. */
  keepConflict(memoId: string, known?: MemoInfo): void {
    this.conflictKept = { memoId };
    this.keptKnown = known;
    const listed = this.host.memoInfo(memoId);
    const name = listed ?? known;
    const actions: BannerAction[] = [];
    if (listed) actions.push(this.action(OPEN_ORIGINAL, async () => this.host.openMemo(memoId)));
    actions.push(this.action(DISMISS, async () => this.dismissConflictKept()));
    this.setBanner({
      kind: "info",
      text: conflictKeptText(name ? displayName(name.file) : null),
      actions,
    });
  }

  /** A question about this file takes the banner's place for as long as it is open; the
   * kept-conflict note stays in the session and comes back when the banner ends. */
  protected setBanner(banner: BannerState | null): void {
    if (banner === null && this.conflictKept) {
      this.keepConflict(this.conflictKept.memoId, this.keptKnown);
      return;
    }
    super.setBanner(banner);
  }

  /** Only 「닫기」 ends the note. */
  private dismissConflictKept(): void {
    this.conflictKept = null;
    this.keptKnown = undefined;
    this.setBanner(null);
  }

  async handOver(): Promise<boolean> {
    await this.saveNow();
    return !this.unsaved && !this.saveFailed && !asksAboutFile(this.banner);
  }

  async close(): Promise<boolean> {
    // Over only with nothing unsaved: text that came in while the memo was named or deleted is
    // written too (the editor has let go of the tab by now, `AppController.closeDoc`).
    do {
      await this.saveNow();
      // Still unsaved: keep the tab, and the text in it, rather than lose what the error was about.
      // A conflict waits for its answer even when the text is the saved one: the file is not.
      if (this.unsaved || this.conflicted) return false;
      // An empty new memo leaves no file behind (spec 「세션」); "new" means tote still names it.
      if (this.info.autoTitle && this.state && isBlank(this.state.doc)) {
        try {
          // Kept when another app has written into the file meanwhile: the memo stays in the list
          // with that text, and the watcher's report brings the rest.
          if (await this.host.backend.deleteMemo(this.info.id)) this.host.changed(this, "deleted");
        } catch (error) {
          this.fail(error);
        }
      } else await this.retitle();
    } while (this.unsaved);
    return true;
  }

  /** What the memo list says of this memo now, from a listing asked for when `setInfo` had run
   * `changes` times: another window's rename or pin, taken when the name, its title, its language
   * or its pin differ. A listing that set out before this tab's own
   * change of name answered is older than what the tab knows, and is not followed. */
  follow(listed: MemoInfo, changes: number): void {
    if (changes !== this.infoChanges) return;
    const { file, autoTitle, language, pinned } = listed;
    if (
      file === this.info.file &&
      autoTitle === this.info.autoTitle &&
      language === this.info.language &&
      pinned === this.info.pinned
    )
      return;
    // Whole: the tab's own time, size and preview may be older than the listing's (another app's
    // edit is reread without new info). A viewed time the list has is kept there (`upsert`).
    this.setInfo(listed);
  }

  /** How many times `setInfo` has run, for `follow`. */
  get infoChanges(): number {
    return this.infoCount;
  }

  private infoCount = 0;

  /** Returns the language's refresh when the extension changed, for a caller to wait on. */
  private setInfo(info: MemoInfo): Promise<void> | undefined {
    this.infoCount++;
    const extensionChanged = splitName(info.file).ext !== splitName(this.info.file).ext;
    this.info = info;
    this.language = info.language ?? null;
    this.host.changed(this, "info");
    // A new extension is a new language: its configuration is read, then the editor follows.
    return extensionChanged ? this.refreshLanguage() : undefined;
  }
}

export class ExternalDoc extends Doc {
  readonly kind = "external" as const;
  /** Edited since the last ⌘S (or restored from a draft). */
  modified = false;
  exists = false;
  /** Bytes on disk when the file was read; a viewer is told it. */
  size = 0;
  /** 「파일 버전 사용」 dropped the draft: the next edit, which may be the ⌘Z that brings the edits
   * back, has its draft written at once. They are in no file until then. */
  private draftAtOnce = false;
  /** The conflict open is about a restored draft: 「내 버전」 leaves it unsaved, for ⌘S. */
  private overDraft = false;
  /** `watchExternal` was asked for this tab and not yet undone. */
  private watching = false;

  constructor(
    host: DocHost,
    readonly path: string,
  ) {
    super(host);
  }

  get fileName() {
    return basename(this.path);
  }
  get source(): FileSource {
    return { kind: "external", path: this.path };
  }
  get tabRef(): TabRef {
    return { kind: "external", path: this.path };
  }
  get title() {
    return basename(this.path);
  }
  get hint() {
    return this.path;
  }
  get dirty() {
    return this.modified;
  }
  get lineFormat(): { eol: Eol; bom: boolean } {
    return { eol: this.eol, bom: this.bom };
  }
  protected get writeKey() {
    return `${this.tabId}:draft`;
  }

  /** The bytes as they stand, for an import; `null` when the file is not open as text. */
  currentBytes(): Uint8Array | null {
    return this.state ? this.encode(this.state.doc) : null;
  }

  protected async read(): Promise<Uint8Array | Problem> {
    this.watch();
    const info = await this.host.backend.openExternal(this.path);
    this.exists = info.exists;
    this.size = info.size;
    if (info.draft) {
      const draft = await this.host.backend.readExternalDraft(this.path);
      // ⌘S writes the file before it drops the draft, so a draft that failed to go leaves one
      // equal to the disk. Opening that as "modified" would warn about edits that are saved.
      if (
        info.draft.diskChanged &&
        info.exists &&
        info.kind === "text" &&
        info.size === draft.length &&
        (await this.dropDraftEqualToDisk(draft))
      ) {
        return draft;
      }
      this.modified = true;
      if (info.draft.diskChanged) this.draftOverChangedFile(info.exists);
      return draft;
    }
    if (!this.forceText && info.kind !== "text") return "binary";
    if (info.size > MAX_EDITOR_BYTES) return "too-large";
    return info.exists ? this.host.backend.readExternal(this.path) : new Uint8Array();
  }

  /** Spec 「외부 변경」: a draft over a file that changed since asks which to keep. 「내 버전」
   * leaves the edits unsaved, for ⌘S — a draft is written only when the person saves — and makes
   * the file as it is now what that ⌘S is measured against (`rebaseExternal`): the choice is
   * about this version of the file, and a later one is asked about again. A file gone since has
   * no disk version to take: the deleted banner offers to write it back. */
  private draftOverChangedFile(exists: boolean): void {
    if (!exists) return this.deletedBanner(() => this.save());
    this.overDraft = true;
    this.conflictBanner();
  }

  async answer(side: Kept, shown?: DecodedText): Promise<boolean> {
    if (side === "disk") return this.takeDisk(shown);
    if (!this.overDraft) return (await this.write(shown)) !== "changed";
    const kept = await this.keepTheirs(shown);
    if (kept === "changed") return false;
    if (kept === "none") await this.host.backend.rebaseExternal(this.path);
    this.setBanner(null);
    return true;
  }

  /** The end of a question is the end of what it was about. */
  protected setBanner(banner: BannerState | null): void {
    if (banner?.kind !== "conflict") this.overDraft = false;
    super.setBanner(banner);
  }

  /** The draft first: while there is one, a read does not move what it is measured against, and a
   * look at the file's text is no answer to the question about it. */
  async compared(): Promise<Compared | null> {
    await this.leave();
    return super.compared();
  }

  /** Another app changed or removed the file (`watchExternal`). A clean tab reads it again; one
   * with edits since ⌘S asks, 「내 버전」 being a save. */
  async onOutside(change: ExternalState): Promise<void> {
    // Not read yet, or not shown as text: it reads the file as it is when it is shown.
    if (!this.state) return change === "modified" ? this.retryProblem() : undefined;
    if (change === "removed") {
      this.exists = false;
      return this.deletedBanner(() => this.save());
    }
    if (this.modified) return this.conflictBanner();
    return this.rereadThen(async () => {
      let bytes: Uint8Array | null = null;
      let refused: unknown = null;
      try {
        bytes = await this.host.backend.readExternal(this.path);
      } catch (error) {
        refused = error;
      }
      // Typed while it was read: that text must not be replaced, whatever the answer. `modified`
      // tells: a ⌘S, which would clear it, waits for this answer (`save`).
      if (this.modified) return this.conflictBanner();
      if (!bytes) return this.reloadRefused(refused) ? undefined : this.fail(refused);
      this.exists = true;
      this.size = bytes.length;
      this.reload(bytes);
      if (this.banner) this.setBanner(null);
    });
  }

  protected async readTheirs(): Promise<DecodedText | null> {
    const { backend } = this.host;
    try {
      const { exists, size } = await backend.openExternal(this.path);
      if (!exists || size > MAX_EDITOR_BYTES) return null;
      return shownText(await backend.readExternal(this.path));
    } catch {
      return null;
    }
  }

  /** 「내 버전」: the file's text goes into the undo history (`keep`), and the file as it is now is
   * what the next ⌘S is measured against: an ordinary save, refused when the file has changed again
   * by then. Measured first and read after, so a change between the two is refused as well.
   * `none`: there is no text to keep. `changed`: it is not the text `shown` — looked at once before
   * it is measured, since measuring is what makes the edits good for the file as it is. */
  private async keepTheirs(shown?: DecodedText): Promise<"kept" | "none" | "changed"> {
    if (shown && !sameText(await this.readTheirs(), shown)) return "changed";
    try {
      await this.host.backend.rebaseExternal(this.path);
    } catch {
      return "none";
    }
    const theirs = await this.readTheirs();
    if (shown && !sameText(theirs, shown)) return "changed";
    if (theirs === null) return "none";
    await this.host.settle(this);
    this.keep(theirs.text);
    return "kept";
  }

  /** 「디스크 버전」: the edits and their draft go for the file's text; ⌘Z brings the edits back
   * (`take`). */
  private async takeDisk(shown?: DecodedText): Promise<boolean> {
    if (shown && !sameText(await this.readTheirs(), shown)) return false;
    let bytes: Uint8Array | null;
    try {
      // Again for what was typed meanwhile: its draft must not outlive the choice, nor be there
      // when the file is read, or later edits would be measured against the file as it was before.
      do {
        await this.discard();
        bytes = await this.host.backend.readExternal(this.path);
        await this.host.settle(this);
      } while (this.modified);
    } catch (error) {
      if (!this.reloadRefused(error)) {
        this.editedStill();
        this.fail(error);
        return true;
      }
      bytes = null;
    }
    if (shown && !sameText(bytes && shownText(bytes), shown)) {
      // Changed as it was taken.
      this.editedStill();
      return false;
    }
    this.exists = true;
    if (bytes) {
      this.size = bytes.length;
      this.take(bytes);
      this.draftAtOnce = true;
    }
    this.setBanner(null);
    return true;
  }

  /** The file's text was not taken after all: the edits are unsaved as before, and have their draft,
   * which `discard` dropped, again at once. The question stays open. */
  private editedStill(): void {
    this.draftAtOnce = true;
    this.edited();
  }

  /** Changes other apps make to the file come to `onOutside` from here on. */
  private watch(): void {
    if (this.watching) return;
    this.watching = true;
    this.host.backend
      .watchExternal(this.path)
      .catch((error: unknown) => console.warn(`cannot watch ${this.path}`, error));
  }

  /** The tab closed, or became a memo. */
  stopWatching(): void {
    if (!this.watching) return;
    this.watching = false;
    this.host.backend
      .unwatchExternal(this.path)
      .catch((error: unknown) => console.warn(`cannot stop watching ${this.path}`, error));
  }

  /** Best effort: on any failure the draft stays and opens as a draft. Drops it only when it is
   * byte-for-byte the disk's, then asks to open again so the backend's base is the disk's hash
   * rather than the dead draft's (a later edit would otherwise look like "disk changed"). */
  private async dropDraftEqualToDisk(draft: Uint8Array): Promise<boolean> {
    try {
      if (!sameBytes(draft, await this.host.backend.readExternal(this.path))) return false;
      await this.host.backend.discardExternalDraft(this.path);
      await this.host.backend.openExternal(this.path);
      return true;
    } catch {
      return false;
    }
  }

  protected edited(): void {
    if (!this.modified) {
      this.modified = true;
      this.host.changed(this, "dirty");
    }
    const delay = this.draftAtOnce ? 0 : DRAFT_DELAY_MS;
    this.draftAtOnce = false;
    this.host.writes.schedule(this.writeKey, delay, () => this.keepDraft());
  }

  /** Losing the edits since the last ⌘S is a loss too, so a failed draft is retried like a memo. */
  private async keepDraft(): Promise<void> {
    if (!this.modified || !this.state) return this.clearSaveFailed();
    try {
      await this.host.backend.keepExternalDraft(this.path, this.encode(this.state.doc));
    } catch (error) {
      return this.failSave(error, this.writeKey, () => this.keepDraft());
    }
    const retried = this.saveFailed;
    this.clearSaveFailed();
    if (retried) {
      this.error = null;
      this.host.changed(this, "recovered");
    }
  }

  /** ⌘S. Returns whether the file was written. A file holding another app's text the tab has not
   * read is left alone and asked about (spec 「외부 변경」) — unless the conflict banner is in
   * sight: its 「내 버전」 is this save, and so is a ⌘S over it. That text is read first, for ⌘Z
   * (`keepTheirs`). */
  async save(): Promise<boolean> {
    return (await this.write()) === "written";
  }

  /** `changed`: the file holds a text the person has not answered for — or, with `shown`, not the
   * one they answered for. */
  private async write(shown?: DecodedText): Promise<"written" | "failed" | "changed"> {
    if (!this.state) return "written";
    const asked = this.conflicted;
    await this.rereadSettled();
    // The reread this save waited for found typed text and asked: the ⌘S came before the question.
    if (!asked && this.conflicted) return "changed";
    const kept = asked ? await this.keepTheirs(shown) : null;
    if (kept === "changed") return "changed";
    if (!this.state) return "written";
    await this.settleDraft();
    const text = this.state.doc;
    try {
      await this.host.backend.saveExternal(this.path, this.encode(text), kept === "none");
    } catch (error) {
      // Settling dropped the draft's write, or its retry; the edits still need their draft — a
      // quit right after would otherwise go with them in no file at all.
      if (this.saveFailed) this.retryLater(this.writeKey, () => this.keepDraft());
      else this.host.writes.schedule(this.writeKey, DRAFT_DELAY_MS, () => this.keepDraft());
      // Not a failed save: the banner asks.
      if (errorCode(error) === "conflict") {
        this.conflictBanner();
        return "changed";
      }
      this.fail(error);
      return "failed";
    }
    this.exists = true;
    this.notice = null;
    this.error = null;
    this.clearSaveFailed();
    // Saving is a choice too: what is on disk is now the tab's.
    if (this.banner) this.setBanner(null);
    if (this.state.doc === text) this.modified = false;
    // Typed while saving: those edits are still unsaved and need their draft.
    else this.host.writes.schedule(this.writeKey, DRAFT_DELAY_MS, () => this.keepDraft());
    this.host.changed(this, "saved");
    return "written";
  }

  /** 「저장하지 않음」: the file stays as it is on disk and the draft goes. */
  async discard(): Promise<void> {
    await this.settleDraft();
    this.modified = false;
    this.clearSaveFailed();
    await this.host.backend.discardExternalDraft(this.path);
    this.host.changed(this, "dirty");
  }

  /** Edits wait for their draft; the draft, not the file, is what keeps them. */
  get unwritten(): boolean {
    return this.host.writes.pending(this.writeKey);
  }

  /** A failed `keepDraft` leaves the scheduler's slot empty, so a second try is made here: this
   * is what the window close and quit run, and the draft is all that survives them. */
  async leave(): Promise<void> {
    await this.host.writes.flush(this.writeKey);
    if (!this.saveFailed) return;
    this.host.writes.schedule(this.writeKey, 0, () => this.keepDraft());
    await this.host.writes.flush(this.writeKey);
  }

  flush(): Promise<void> {
    return this.leave();
  }

  /** The choice lives in the session only; the file on disk is not touched. */
  async changeLanguage(lang: LanguageInfo): Promise<void> {
    this.language = lang.id;
    await this.refreshLanguage();
  }

  /** The edits go as the draft the other window opens. */
  async handOver(): Promise<boolean> {
    await this.leave();
    return !this.saveFailed && !asksAboutFile(this.banner);
  }

  async close(ask: CloseAsk): Promise<boolean> {
    const closed = await this.mayClose(ask);
    if (closed) this.stopWatching();
    return closed;
  }

  private async mayClose(ask: CloseAsk): Promise<boolean> {
    if (!this.modified) return true;
    const choice = await ask();
    if (choice === "cancel") return false;
    if (choice === "save") {
      if (!(await this.save())) return false;
    } else await this.discard();
    // Edited meanwhile: not what was asked about, so the tab stays.
    return !this.modified;
  }

  /** No draft write pending or running: one landing after a save or discard would bring the
   * draft back. */
  private async settleDraft(): Promise<void> {
    this.cancelRetry();
    this.host.writes.cancel(this.writeKey);
    await this.host.writes.flush(this.writeKey);
  }
}

export const TRASHED_TEXT = "휴지통에 있는 메모";
export const RESTORE = "복원";
export const PURGE = "영구 삭제";

/** A tab that holds a place among the windows' tabs and has a file a viewer can read. */
export type PlacedDoc = MemoDoc | ExternalDoc;

/** What the trashed tab's banner buttons ask the window to do with its memo. */
export interface TrashActions {
  restore(id: string): Promise<void>;
  purge(id: string): Promise<void>;
}

/** A memo in the trash, shown read-only in its original language (memo trash spec 「내용 보기」).
 * It holds no place among the windows' tabs and stays out of the session: the trash is the same in
 * every window, and nothing would be lost if it did not come back. Restored, the window puts a
 * `MemoDoc` in its place; purged or emptied, it closes. */
export class TrashDoc extends Doc {
  readonly kind = "trashed" as const;

  constructor(
    host: DocHost,
    readonly info: TrashedInfo,
    actions: TrashActions,
  ) {
    super(host);
    this.language = info.language ?? null;
    this.banner = {
      kind: "trash",
      text: `${TRASHED_TEXT} · ${deletedLabel(info.deletedMs)}`,
      actions: [
        this.action(RESTORE, () => actions.restore(info.id)),
        this.action(PURGE, () => actions.purge(info.id)),
      ],
    };
  }

  get fileName() {
    return this.info.file;
  }
  get source(): null {
    return null;
  }
  get tabRef(): null {
    return null;
  }
  get title() {
    return displayName(this.info.file);
  }
  get hint() {
    return `${this.info.file} · 휴지통`;
  }
  get dirty() {
    return false;
  }
  get unwritten() {
    return false;
  }

  protected async read(): Promise<Uint8Array | Problem> {
    if (!this.forceText && this.info.kind !== "text") return "binary";
    // The trash list carries no size to check first: the native side turns one this big away
    // unread, and the tab shows what a memo tab's own size check would.
    try {
      return await this.host.backend.readTrashed(this.info.id);
    } catch (error) {
      if (errorCode(error) === "too-large") return "too-large";
      throw error;
    }
  }

  /** Nothing else writes a memo in the trash: no conflict asks. */
  async answer(): Promise<boolean> {
    return true;
  }
  protected async readTheirs(): Promise<null> {
    return null;
  }

  /** Read-only (`EditorOptions.readOnly`): no edit reaches it. */
  protected edited(): void {}
  protected get writeKey() {
    return `${this.tabId}:none`;
  }

  async leave(): Promise<void> {}

  async flush(): Promise<void> {}

  async close(): Promise<boolean> {
    return true;
  }

  /** Another window would have no place nor session entry for it. */
  async handOver(): Promise<boolean> {
    return false;
  }

  /** A memo's language is its file's extension: the trash's file is not to be renamed. */
  async changeLanguage(): Promise<void> {}
}

/** A banner whose answer would be lost on the way: another window would read the file afresh. */
export function asksAboutFile(banner: BannerState | null): boolean {
  return banner?.kind === "conflict" || banner?.kind === "deleted";
}

/** The text of a file's `bytes`; null when a tab would not show it as text (`Problem`). */
function shownText(bytes: Uint8Array): DecodedText | null {
  if (bytes.length > MAX_EDITOR_BYTES) return null;
  const decoded = decodeText(bytes);
  if (!decoded || longestLine(decoded.text) > LONG_LINE_LIMIT) return null;
  return { ...decoded, text: editorText(decoded.text) };
}

/** The same file as far as anyone could see: its text and how it is written. */
function sameText(a: DecodedText | null, b: DecodedText): boolean {
  return a !== null && a.text === b.text && a.eol === b.eol && a.bom === b.bom;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** 「워크스페이스로 가져오기」 (spec 「가져오기」): copies the external file — with its unsaved edits —
 * into the workspace and returns the memo that takes over its tab. The original is left as it is.
 * The memo takes the text as it was sent, which is what its file holds: the caller keeps the keys
 * off the tab meanwhile, and what the tab came to hold all the same is not carried over. `place`
 * puts the memo where the tab is, before it takes the text. */
export async function importExternal(
  ext: ExternalDoc,
  host: DocHost,
  place: (memo: MemoDoc) => void = () => {},
): Promise<MemoDoc> {
  const sent = ext.state;
  const format = ext.lineFormat;
  const bytes = ext.currentBytes();
  const info = bytes
    ? await host.backend.importMemo(ext.fileName, bytes)
    : await host.backend.importFile(ext.path);
  await ext.discard();
  ext.stopWatching();
  const memo = new MemoDoc(host, info);
  memo.scrollAnchor = ext.scrollAnchor;
  memo.mode = ext.mode;
  // A language picked for the file stays with the text; as a memo it is kept the memo way. The
  // import has happened by then, so a failure here leaves it standing: `memo.error` says why,
  // for the caller to show once the memo has the tab (another import would make a second memo).
  const lang = ext.language && host.languages().find((l) => l.id === ext.language);
  if (lang) {
    try {
      await memo.changeLanguage(lang);
    } catch (error) {
      memo.error = error;
    }
  }
  // Last, with nothing to wait for after it: the tab is the memo's from here.
  place(memo);
  if (sent) memo.adopt(sent, format);
  return memo;
}
