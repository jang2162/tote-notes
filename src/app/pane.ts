import { isolateHistory } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";

import {
  errorCode,
  type Backend,
  type FileSource,
  type MenuPoint,
  type ViewerInfo,
} from "../backend/types";
import { splitName } from "../core/names";
import { settleComposition } from "../editor/compose";
import { openSearchBar, openSearchWithReplace } from "../editor/search-bar";
import type { Registry } from "../extensions/registry";
import type { ThemeManager } from "../theme/manager";
import { h, type Public } from "../ui/dom";
import type { Screens } from "../ui/screens";
import type { StatusBar } from "../ui/status-bar";
import type { PaneTools } from "../ui/pane-tools";
import type { TabDrag, TabStrip } from "../ui/tab-bar";
import { dragsWindow } from "../ui/window-drag";
import { colorCode, type CodeHighlighter } from "../viewer/code-colors";
import { ViewerHost, type PreviewRequests } from "../viewer/host";
import { classifyLink } from "../viewer/links";
import { LargeTextViewer } from "../viewer/large-text";
import { ExternalDoc, MemoDoc, type Doc, type Problem } from "./docs";
import { describeError } from "./errors";
import { Surface } from "./surface";
import { Tabs } from "./tabs";

export const NOT_OPENABLE = "미리 볼 수 없는 파일입니다";
export const OPEN_AS_TEXT = "텍스트로 열기";
/** What an empty pane says, however many panes the window has. */
export const EMPTY_TITLE = "열린 메모가 없습니다";
/** What it says in a workspace without a memo, over how to start (`emptyNote`). */
export const NO_MEMOS = "메모가 없습니다";
export const EMPTY_NEW_MEMO = "새 메모";

/** How memos are kept, and the keys that start one from another app, when there are any. */
export function emptyNote(quickNote: string | null): string {
  const kept = "적는 대로 저장됩니다.";
  return quickNote ? `${kept} 다른 앱을 쓸 때는 ${quickNote} 단축키로 바로 적습니다.` : kept;
}

/** What the empty pane's button says under the pointer: the shortcut `new-memo` has now, when the
 * shortcuts are read and it has one. */
export function emptyHint(shortcut: string | null | undefined): string {
  return shortcut ? `${EMPTY_NEW_MEMO} (${shortcut})` : EMPTY_NEW_MEMO;
}

const PROBLEM_TEXT: Record<Problem, string> = {
  binary: NOT_OPENABLE,
  "not-utf8": "텍스트로 열 수 없는 파일입니다",
  "too-large": "100MB가 넘어 편집기로 열 수 없습니다",
  "long-line": "한 줄이 너무 길어 편집기로 열 수 없습니다",
  missing: "파일을 찾을 수 없습니다",
  unreadable: "파일을 불러오지 못했습니다",
};

/** The status bar's hint over a preview, naming the shortcut `toggle-preview` has now. */
function previewHint(shortcut: string | null | undefined): string {
  return shortcut ? `미리보기 · 편집은 ${shortcut}` : "미리보기";
}
const LARGE_TEXT_HINT = "파일이 커서 읽기 전용으로 열었습니다";
/** A checkbox pressed in a preview drawn from a text the tab no longer holds (spec 2026-11-14
 * md-preview 「체크박스」). */
export const TASK_STALE = "메모가 변경되어 미리보기를 새로 고쳤습니다. 다시 선택하세요.";
export const TASK_NOT_FOUND = "메모에서 이 할 일을 찾지 못했습니다";
export const LINK_REFUSED = "열 수 없는 링크입니다";

/** A panel on show that reads its file through tokens issued to `owner`; closing it revokes them. */
interface TokenPanel {
  doc: Doc;
  owner: string;
  host: { destroy(): void; setTheme?(theme: Record<string, string>): void };
}

/** The bundled Markdown preview: the one viewer given a preview's requests (spec 2026-11-14
 * md-preview 「뷰어 API 추가」). They change the tab's text and open links, so a preview viewer of
 * any other extension — none can be installed yet (registry: bundled viewers only) — gets none. */
const isMarkdownPreview = (viewer: ViewerInfo) =>
  viewer.extension === "tote.markdown-preview" && viewer.id === "markdown";

/** What a pane needs from its window. */
export interface PaneHost {
  readonly backend: Backend;
  readonly registry: Registry;
  readonly theme: ThemeManager;
  /** The window's panes in the order of its layout's leaves (depth first). */
  readonly panes: readonly Pane[];
  /** The pane the keys, the menu and the status bar go to. */
  readonly focused: Pane;
  /** The window wrote its tabs to close or to switch its workspace: no pane shows a tab until it
   * stays (`AppController.leave`). */
  readonly leaving: boolean;
  /** The status bar while it speaks for `pane` (the focused pane), else null. */
  statusOf(pane: Pane): Public<StatusBar> | null;
  /** `pane` now shows `doc`, or nothing: the memo list and the status bar's language follow. */
  showing(pane: Pane, doc: Doc | null): void;
  /** Tells the highlight worker which documents are on screen: every pane's active tab. */
  syncHighlightVisibility(): void;
  /** The window's highlight worker: a Markdown preview's code blocks are coloured by it. */
  readonly highlight: CodeHighlighter;
  /** A preview's relative link `path`, read from folder `dir` (spec 2026-11-14 md-preview
   * 「링크」): the workspace's memo it names comes on show. What to tell the person when there is
   * none, or null when it opened. */
  openLinkedMemo(path: string, dir: string | null): Promise<string | null>;
  /** The tab came on show in a pane: a memo's viewed time is now (spec 2026-10-30 「정렬」). */
  viewed(doc: Doc): void;
  /** The shortcut app command `id` has now, as written (`shortcutHint` in src/shortcuts/keys.ts);
   * null when it has none, undefined while the table is not read. */
  shortcutHint(id: string): string | null | undefined;
  /** What an empty pane says of a workspace without a memo; null for one that has some. */
  emptyNote(): string | null;
  /** Numbers the large text searches of the window: the backend keeps only the latest one
   * running, so two viewers in one window must not reuse a number. */
  nextTextSearch(): number;
  closeTab(tabId: string): Promise<void>;
  /** What the pane's own parts are drawn with. */
  readonly screens: Screens;
  /** Tab `tabId` of a pane has started to be dragged: the window says where it may go. */
  dragTab(tabId: string): TabDrag;
  /** Tab `tabId` was moved within `pane`'s bar. */
  placeTab(tabId: string, pane: Pane, index: number): void;
  /** Tab `tabId` of a pane was right-clicked: its context menu. */
  tabMenu(tabId: string): Promise<void>;
  /** `pane`'s ⋯ button: the menu of its active tab, at `at`. */
  paneMenu(pane: Pane, at: MenuPoint): Promise<void>;
  /** `pane`'s 미리보기 button. */
  previewIn(pane: Pane): Promise<void>;
  /** A new memo in `pane`, which takes the focus: after its active tab, or as its last tab. */
  newMemoIn(pane: Pane, at: "after-active" | "end"): Promise<void>;
  /** Whether a press on `pane`'s tab bar may drag the window: laid out for macOS, and the pane on
   * the window's top line. */
  canDragWindow(pane: Pane): boolean;
  /** Hands the press going on to the system, which drags the window. */
  dragWindow(): void;
  saveSessionSoon(): void;
  report(error: unknown): void;
  mark(name: string): void;
  markNextFrame(name: string): void;
}

/** One editor pane of a window: its tab bar, its tabs, and the editor area showing the active
 * one — the editor, a placeholder or a viewer panel. */
export class Pane {
  readonly view = new EditorView();
  readonly tabs = new Tabs();
  readonly surface: Surface;
  readonly tabBar: TabStrip;
  /** The buttons at the end of the tab bar, where the screens draw them. */
  private readonly tools: PaneTools | undefined;
  /** The pane's top row: the tab bar, and in front of it the lead when this is the top left pane
   * (`attachLead`), whatever the sidebar's state; the lead shows only while it is collapsed. */
  readonly head: HTMLElement;
  /** Focusable, to take the keys while it shows no editor (`takeKeys`). */
  readonly el: HTMLElement;
  /** A search result's line in a memo the large text viewer shows, for the viewer to go to once
   * it is open: it opens on its own time, after the click is handled. */
  pendingLine: { memoId: string; line: number } | null = null;
  private panel: TokenPanel | null = null;
  /** Numbers the views, so each owns its tokens alone: a tab left and come back to is a new one. */
  private views = 0;
  /** The tab whose activation waits for its first frame (`open-first-paint`) — a timing mark,
   * tests/measure/perf.md. */
  private painting: string | null = null;

  constructor(
    readonly id: string,
    private readonly host: PaneHost,
  ) {
    // Not field initializers: those run before `host` is assigned.
    this.surface = new Surface(this.view, host.screens);
    this.tabBar = host.screens.tabBar({
      select: (tab) => void this.activateTab(tab),
      close: (tab) => void this.host.closeTab(tab),
      drag: (tab) => this.host.dragTab(tab),
      place: (tab, index) => this.host.placeTab(tab, this, index),
      menu: (tab) => void this.host.tabMenu(tab),
      newTab: () => void this.host.newMemoIn(this, "end"),
    });
    this.tools = host.screens.paneTools?.({
      preview: () => void this.host.previewIn(this),
      menu: (at) => void this.host.paneMenu(this, at),
    });
    this.head = h("div", { class: "pane-head" }, this.tabBar.el, this.tools?.el ?? null);
    this.el = h("div", { class: "pane", tabIndex: -1 }, this.head, this.surface.el);
    this.view.scrollDOM.addEventListener("scroll", () => this.host.saveSessionSoon(), {
      passive: true,
    });
    // The bar's own free space, as its `dblclick` reads it; the tabs drag themselves.
    dragsWindow(this.tabBar.el, {
      isFree: (target) => this.tabBar.isFree(target),
      canDrag: () => this.host.canDragWindow(this),
      start: () => this.host.dragWindow(),
    });
    if (!this.tools) return;
    // The room round the buttons is the row's own too.
    dragsWindow(this.tools.el, {
      isFree: (target) => !target.closest("button"),
      canDrag: () => this.host.canDragWindow(this),
      start: () => this.host.dragWindow(),
    });
  }

  /** Puts `lead` in front of the tab bar, taking it from the pane that had it. */
  attachLead(lead: HTMLElement): void {
    if (lead.parentElement !== this.head) this.head.prepend(lead);
  }

  /** The large text viewer on show (public: the UI tests call `goToLine`). */
  get largeText(): { doc: Doc; viewer: LargeTextViewer; owner: string } | null {
    const open = this.panel;
    if (!open || !(open.host instanceof LargeTextViewer)) return null;
    return { doc: open.doc, viewer: open.host, owner: open.owner };
  }

  /** Lands a syllable still being composed in the tab the editor shows, before the editor lets go
   * of it: only the main cursor is composed, and the others get the syllable as the composition
   * ends (src/editor/ime.ts) — a tab saved before that holds it at one cursor. Ending it takes
   * the keys from the editor, which gets them back unless something else took them meanwhile.
   * False when nothing was being composed: nothing was waited for. */
  async settle(): Promise<boolean> {
    if (!this.view.composing) return false;
    await settleComposition(this.view);
    if (this.surface.showsEditor && document.activeElement === document.body) this.view.focus();
    return true;
  }

  async activate(doc: Doc): Promise<void> {
    if (this.tabs.active === doc) return;
    // Closed while the composition ended. Another tab picked meanwhile is the one left below.
    if ((await this.settle()) && !this.tabs.list.includes(doc)) return;
    const previous = this.tabs.active;
    if (previous === doc) return;
    this.host.mark(`open-start:${doc.tabId}`);
    this.painting = doc.tabId;
    if (!(doc instanceof MemoDoc) || doc.info.id !== this.pendingLine?.memoId)
      this.pendingLine = null;
    if (previous) {
      this.capture(previous);
      void previous.leave();
    }
    this.tabs.active = doc;
    this.host.viewed(doc);
    this.host.syncHighlightVisibility();
    this.renderTabs();
    // The switch lets go of the tab left at once, whatever the new tab shows and however long it
    // takes to come (a read, a token, a scan): keys typed meanwhile are dropped, not saved there.
    this.surface.showNothing();
    this.surface.banner.render(doc.banner);
    await doc.ensureLoaded();
    // Loading can mark the tab dirty (a restored draft), which the render above could not know.
    this.renderTabs();
    if (this.tabs.active !== doc) return; // another tab was picked while this one loaded
    this.show(doc);
    this.host.saveSessionSoon();
  }

  private activateTab(tabId: string): Promise<void> {
    const doc = this.tabs.byId(tabId);
    return doc ? this.activate(doc) : Promise.resolve();
  }

  /** The active tab's text was read again. The view still holds the old state, so the scroll is
   * taken from it before the new one goes in. */
  showReloaded(doc: Doc): void {
    const editing = doc.state && !doc.problem && doc.mode === "edit";
    if (!editing || !this.surface.showsEditor) return this.show(doc);
    doc.scrollAnchor = this.view.lineBlockAtHeight(this.view.scrollDOM.scrollTop).from;
    this.surface.replaceState(doc.state!, doc.scrollAnchor);
    this.host.statusOf(this)?.setPosition(this.view.state);
  }

  show(doc: Doc): void {
    // Its text is written for good: a key typed into it now would be lost with the window, or land
    // after the new window has read the tab.
    if (doc.leaving || this.host.leaving) {
      this.surface.showNothing();
      return;
    }
    this.closePanel();
    this.surface.banner.render(doc.banner);
    const state = doc.problem ? null : doc.state;
    this.host.showing(this, doc);
    this.drawTools();
    const status = this.host.statusOf(this);
    status?.setMessage(doc.notice ?? "");
    // A trashed memo has no file a viewer could read — a preview's pictures included: its text
    // shows in the editor or not at all.
    const source = doc.source;
    if (state) {
      const preview =
        doc.mode === "preview" && source
          ? this.host.registry.viewerFor(doc.fileName, "preview")
          : undefined;
      if (preview) {
        this.openViewer(doc, source!, preview, state.doc.toString());
        this.keepKeys();
        status?.setPosition(null);
        // A notice of the document (a restored draft) is not to be hidden by the mode's hint.
        if (!doc.notice) status?.setMessage(this.previewHint());
        return;
      }
      // The language may have changed under a preview (detection on leaving), taking its viewer.
      doc.mode = "edit";
      this.surface.showEditor(state, doc.scrollAnchor, this.host.focused === this);
      this.markPainted(doc);
      status?.setPosition(this.view.state);
      return;
    }
    status?.setPosition(null);
    this.keepKeys();
    if (source && (doc.problem === "too-large" || doc.problem === "long-line")) {
      void this.openLargeText(doc, source);
      return;
    }
    const viewer =
      source && doc.problem === "binary" && !doc.forceText
        ? this.host.registry.viewerFor(doc.fileName, "primary")
        : undefined;
    if (viewer) this.openViewer(doc, source!, viewer);
    else this.showProblem(doc);
  }

  showEmpty(): void {
    this.closePanel();
    this.surface.banner.hide();
    this.showEmptyText();
    this.keepKeys();
    this.host.showing(this, null);
    const status = this.host.statusOf(this);
    status?.setPosition(null);
    status?.setMessage("");
  }

  /** Gives this pane the keys: its editor when it shows one, else the pane itself, so that no
   * other pane's editor goes on typing into a memo the person is not looking at. A viewer frame of
   * this pane keeps them: it was clicked to be used. */
  takeKeys(): void {
    if (this.surface.showsEditor) return this.view.focus();
    const active = document.activeElement;
    if (active instanceof HTMLIFrameElement && this.el.contains(active)) return;
    this.el.focus({ preventScroll: true });
  }

  /** The focused pane has stopped showing an editor: keys that were in a pane come here. Keys in
   * the sidebar or a dialog stay there. */
  private keepKeys(): void {
    if (this.host.focused === this && document.activeElement?.closest(".pane")) this.takeKeys();
  }

  /** The placeholder of a pane with no tabs. */
  showEmptyText(): void {
    const note = this.host.emptyNote();
    this.surface.showEmpty({
      title: note ? NO_MEMOS : EMPTY_TITLE,
      note,
      hint: emptyHint(this.host.shortcutHint("new-memo")),
      action: { label: EMPTY_NEW_MEMO, run: () => void this.host.newMemoIn(this, "after-active") },
    });
  }

  /** The status bar has just come to speak for this pane: it shows what `show` put there. */
  showStatus(): void {
    const doc = this.tabs.active;
    this.host.showing(this, doc);
    const status = this.host.statusOf(this);
    if (!status) return;
    status.setPosition(doc && this.surface.showsEditor ? this.view.state : null);
    let message = doc?.notice ?? "";
    if (doc && !message && this.panel)
      message = this.largeText ? LARGE_TEXT_HINT : doc.mode === "preview" ? this.previewHint() : "";
    status.setMessage(message);
  }

  /** The app's shortcuts changed: the hints that name one say the shortcut there is now. */
  shortcutsChanged(): void {
    this.drawTools();
    if (this.tabs.list.length === 0) this.showEmptyText();
    const doc = this.tabs.active;
    if (doc && !doc.notice && this.panel && !this.largeText && doc.mode === "preview")
      this.host.statusOf(this)?.setMessage(this.previewHint());
  }

  /** Nothing where the pressed 미리보기 button says it, and its tooltip how to go back. */
  private previewHint(): string {
    return this.tools ? "" : previewHint(this.host.shortcutHint("toggle-preview"));
  }

  /** Whether the tab on show has a preview to go to, or is in it. */
  private previewOf(doc: Doc): boolean | null {
    const can = doc.source && doc.state && !doc.problem;
    if (!can || !this.host.registry.viewerFor(doc.fileName, "preview")) return null;
    return doc.mode === "preview";
  }

  /** The pane is gone for good: what React draws in its top row goes. */
  destroyHead(): void {
    this.tabBar.destroy();
    this.tools?.destroy();
  }

  private drawTools(): void {
    const doc = this.tabs.active;
    this.tools?.render(
      doc && {
        preview: this.previewOf(doc),
        previewKeys: this.host.shortcutHint("toggle-preview"),
      },
    );
  }

  /** What 찾기… and 바꾸기… can do with the tab on show. */
  get findable(): { finds: boolean; edits: boolean } {
    const inEditor = this.surface.showsEditor;
    return {
      finds: inEditor || this.largeText !== null,
      edits: inEditor && !this.view.state.readOnly,
    };
  }

  /** 찾기…, 바꾸기…: the editor's bar, or the large text viewer's field. `false` when the tab on show
   * has nothing to find in, or to replace in. */
  find(replace: boolean): boolean {
    const { finds, edits } = this.findable;
    if (!(replace ? edits : finds)) return false;
    const large = this.largeText;
    if (large) large.viewer.focusFind();
    else (replace ? openSearchWithReplace : openSearchBar)(this.view);
    return true;
  }

  /** Takes `doc` out of this pane, open as it is: its panel closes, the tab next to it (or
   * nothing) is shown when it was the active one, and the tab bar is drawn again. What closing a
   * tab or moving it elsewhere does here. By the time this returns its promise the tab is out of
   * the pane's list and no tab is the active one; the next tab becomes it a turn of the microtask
   * queue later — `activate` first lets a composition land — which is before any event comes in. */
  async detach(doc: Doc): Promise<void> {
    const wasActive = doc === this.tabs.active;
    if (this.panel?.doc === doc) this.closePanel();
    const next = this.tabs.remove(doc);
    if (wasActive) {
      if (next) await this.activate(next);
      else {
        this.host.syncHighlightVisibility();
        this.showEmpty();
      }
    }
    this.renderTabs();
  }

  /** The view holds the live state of the active tab; keep where it is scrolled to. */
  capture(doc: Doc): void {
    if (doc !== this.tabs.active || !doc.state || this.view.state !== doc.state) return;
    if (!this.surface.showsEditor) return;
    doc.scrollAnchor = this.view.lineBlockAtHeight(this.view.scrollDOM.scrollTop).from;
  }

  renderTabs(): void {
    // A tab's name, its language or what it holds may have changed: so may what it has a preview of.
    this.drawTools();
    this.tabBar.render(
      this.tabs.list.map((doc) => ({
        id: doc.tabId,
        title: doc.title,
        hint: doc.saveFailed ? `${doc.hint}\n저장 실패: ${describeError(doc.error)}` : doc.hint,
        dirty: doc.dirty,
        failed: doc.saveFailed,
        external: doc.kind === "external",
        trashed: doc.kind === "trashed",
        active: doc === this.tabs.active,
      })),
    );
  }

  /** The viewer on show takes the new theme's colours. */
  setViewerTheme(variables: Record<string, string>): void {
    this.panel?.host.setTheme?.(variables);
  }

  takePendingLine(doc: Doc): void {
    const pending = this.pendingLine;
    const open = this.largeText;
    if (!pending || !open || open.doc !== doc) return;
    if (!(doc instanceof MemoDoc) || doc.info.id !== pending.memoId) return;
    this.pendingLine = null;
    open.viewer.goToLine(pending.line);
  }

  closePanel(): void {
    const open = this.panel;
    if (!open) return;
    this.panel = null;
    open.host.destroy();
    this.revoke(open.owner);
    // A search through a file of gigabytes would otherwise read on for nobody.
    if (open.host instanceof LargeTextViewer) {
      void this.host.backend.cancelTextSearch().catch((error: unknown) => console.warn(error));
    }
  }

  private showProblem(doc: Doc): void {
    // Only a file whose kind is not text may still be text (spec 「뷰어」); a missing, too large
    // or unreadable file, or bytes already read as text, would come back the same.
    const fallback =
      doc.problem === "binary"
        ? { label: OPEN_AS_TEXT, run: () => void this.openAsText(doc) }
        : undefined;
    this.surface.showPlaceholder(PROBLEM_TEXT[doc.problem ?? "unreadable"], fallback);
  }

  private async openAsText(doc: Doc): Promise<void> {
    await doc.openAsText();
    if (doc === this.tabs.active) this.show(doc);
  }

  /** The owner of a view's tokens. The pane's id keeps it apart from another pane's view of the
   * same tab, whose count is its own. */
  private nextOwner(doc: Doc, what: string): string {
    return `${this.id}:${doc.tabId}:${what}:${++this.views}`;
  }

  /** A viewer for `doc` (spec 「뷰어」): a primary viewer for a file the editor cannot show gets a
   * token URL, a preview viewer gets `text` — the text as it is now. The token lives as long as
   * this view: leaving the tab, closing it or a viewer failure revokes it. */
  private openViewer(doc: Doc, source: FileSource, viewer: ViewerInfo, text?: string): void {
    const owner = this.nextOwner(doc, viewer.id);
    const fallBack = () => {
      // Another view took over meanwhile; this one is already gone.
      if (this.panel !== panel) return;
      this.closePanel();
      if (doc !== this.tabs.active) return;
      if (text === undefined) return this.showProblem(doc);
      // A preview that fails leaves the text readable and editable (「텍스트로 열기」 is for a file
      // whose kind is not text), so go back to the editor.
      doc.mode = "edit";
      this.show(doc);
      this.host.statusOf(this)?.setMessage("미리보기를 열지 못했습니다", "error");
      this.host.saveSessionSoon();
    };
    const host = new ViewerHost({
      url: this.host.backend.viewerUrl(viewer.extension, viewer.entry),
      resolveRelative: async (path) => {
        if (this.panel !== panel) return null;
        const url = await this.host.backend.resolveRelative(source, path, owner);
        if (this.panel === panel) return url;
        // The view closed while this was on its way: its tokens were revoked before this one.
        this.revoke(owner);
        return null;
      },
      onError: (message) => {
        console.warn(`viewer ${viewer.id}: ${message}`);
        fallBack();
      },
      preview:
        text !== undefined && isMarkdownPreview(viewer)
          ? this.previewRequests(doc, () => panel)
          : undefined,
    });
    const panel: TokenPanel = { doc, owner, host };
    this.panel = panel;
    this.surface.showPanel(host.el);
    this.markPainted(doc);
    const base = {
      fileName: doc.fileName,
      extension: splitName(doc.fileName).ext.toLowerCase(),
      theme: this.host.theme.active.variables,
    };
    if (text !== undefined) {
      host.start({ ...base, size: text.length, text, readOnly: doc.state?.readOnly ?? true });
      return;
    }
    void this.host.backend
      .issueFileToken(source, owner)
      .then((url) => {
        if (this.panel !== panel) return;
        host.start({
          ...base,
          size: doc instanceof MemoDoc ? doc.info.size : (doc as ExternalDoc).size,
          url,
        });
      })
      .catch((error: unknown) => {
        this.host.report(error);
        fallBack();
      });
  }

  /** What a Markdown preview of `doc` may ask (spec 2026-11-14 md-preview). `panel` is the view
   * asking: a request that comes after it was closed, or that another view replaced, does nothing. */
  private previewRequests(doc: Doc, panel: () => TokenPanel): PreviewRequests {
    const onShow = () => this.panel === panel() && this.tabs.active === doc;
    return {
      toggleTask: (index, drawn) => void this.toggleTask(doc, index, drawn, onShow),
      highlight: (blocks, stale) =>
        colorCode(this.host.highlight, this.host.registry, blocks, stale),
      openLink: (href) => void this.openLink(doc, href, onShow),
    };
  }

  /** Flips the box of the `index`-th task of the text the preview was drawn from, in the tab's
   * text: an edit of its own, undone with ⌘Z in the editor and saved as any other. Nothing changes
   * in a tab that takes no edits, nor when the text is not the one drawn any more — the preview is
   * drawn again from the text as it is. */
  private async toggleTask(
    doc: Doc,
    index: number,
    drawn: string,
    onShow: () => boolean,
  ): Promise<void> {
    const start = doc.state;
    if (!onShow() || !start || start.readOnly) return;
    const status = this.host.statusOf(this);
    const text = start.doc.toString();
    const viewer = this.panel?.host as ViewerHost;
    if (text !== drawn) {
      viewer.update(text);
      status?.setMessage(TASK_STALE, "error");
      return;
    }
    // Loaded on the first press: marked stays out of the window's first bundle.
    const { toggleTask } = await import("../viewer/tasks");
    if (!onShow() || doc.state !== start) return;
    const change = toggleTask(text, index, drawn);
    if (!change) {
      status?.setMessage(TASK_NOT_FOUND, "error");
      return;
    }
    // Not through the editor, which is hidden: an update from it would show a cursor position over
    // the preview. The editor takes the state up when it shows the tab again.
    const { state } = start.update({
      changes: change,
      userEvent: "input.toggle",
      // An undo step of its own: typing before or after must not join it.
      annotations: isolateHistory.of("full"),
    });
    doc.update({ state, startState: start, docChanged: true, selectionSet: false });
    viewer.update(state.doc.toString());
  }

  /** A link pressed in the preview (spec 2026-11-14 md-preview 「링크」). */
  private async openLink(doc: Doc, href: string, onShow: () => boolean): Promise<void> {
    if (!onShow()) return;
    const status = this.host.statusOf(this);
    const target = classifyLink(href);
    try {
      switch (target.kind) {
        case "web":
          return await this.host.backend.openLink(target.url);
        case "anchor":
          return; // the viewer scrolls to it
        case "refused":
          return status?.setMessage(`${LINK_REFUSED}: ${href}`, "error");
        case "file": {
          const dir = doc instanceof ExternalDoc ? parentOf(doc.path) : null;
          const problem = await this.host.openLinkedMemo(target.path, dir);
          if (problem) status?.setMessage(problem, "error");
          return;
        }
      }
    } catch (error) {
      this.host.report(error);
    }
  }

  /** The read-only large text viewer (spec 「크기별 단계」). Its token lives as long as the view. */
  private async openLargeText(doc: Doc, source: FileSource): Promise<void> {
    const owner = this.nextOwner(doc, "large-text");
    const view = this.views;
    // Another tab or view was shown while this one was on its way.
    const stale = () => this.tabs.active !== doc || this.views !== view;
    try {
      const [url, scan] = await Promise.all([
        this.host.backend.issueFileToken(source, owner),
        this.host.backend.scanText(source),
      ]);
      if (stale()) return this.revoke(owner);
      const viewer = new LargeTextViewer({
        url,
        scan,
        fileName: doc.fileName,
        controls: this.host.screens.searchControls,
        search: (query, fromLine) =>
          this.host.backend.searchText(source, query, fromLine, this.host.nextTextSearch()),
      });
      this.panel = { doc, owner, host: viewer };
      this.surface.showPanel(viewer.el);
      this.markPainted(doc);
      this.host.statusOf(this)?.setMessage(LARGE_TEXT_HINT);
      this.takePendingLine(doc);
    } catch (error) {
      // The viewer is not coming: the line must not wait for the next time the tab opens.
      if (doc instanceof MemoDoc && this.pendingLine?.memoId === doc.info.id)
        this.pendingLine = null;
      this.revoke(owner);
      if (stale()) return;
      // Not text after all, by its first bytes (a video named `.ts` over 100MB): said as a text
      // file that is not text is, not as a failure.
      if (errorCode(error) === "not-text") doc.problem = "not-utf8";
      else this.host.report(error);
      this.showProblem(doc);
    }
  }

  /** `open-first-paint`: the frame after the tab being activated first shows its editor or
   * panel. */
  private markPainted(doc: Doc): void {
    if (this.painting !== doc.tabId) return;
    this.painting = null;
    this.host.markNextFrame(`open-first-paint:${doc.tabId}`);
  }

  private revoke(owner: string): void {
    void this.host.backend.revokeFileTokens(owner).catch((error: unknown) => console.warn(error));
  }
}

/** The folder holding the file at `path`. */
function parentOf(path: string): string {
  return path.slice(0, path.lastIndexOf("/")) || "/";
}
