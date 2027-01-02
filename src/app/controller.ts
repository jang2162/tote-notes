import type { EditorState, Extension, StateEffect } from "@codemirror/state";
import { EditorView, type KeyBinding, type ViewUpdate } from "@codemirror/view";

import type {
  Backend,
  FileTarget,
  FlushGoal,
  LanguageInfo,
  MemoInfo,
  MenuPoint,
  PopupMenuItem,
  OutsideChange,
  PerfConfig,
  Settings,
  ShortcutTable,
  TabRef,
  TrashedInfo,
  WindowStart,
  WorkspaceListItem,
  Version,
} from "../backend/types";
import { DEFAULT_EDITOR_SETTINGS, errorCode, type EditorSettings } from "../backend/types";
import { decodeText } from "../core/codec";
import { pageLeaving } from "../core/leaving";
import { MAX_COMPARED } from "../core/line-diff";
import { WriteScheduler } from "../core/scheduler";
import {
  isSessionPane,
  parseTab,
  parseWindowSession,
  sessionPanes,
  type SessionNode,
  type SessionTab,
} from "../core/session";
import { settleComposition } from "../editor/compose";
import { runHistoryMenu } from "../editor/history-menu";
import { isMarkdown, takeDroppedImages, type ImageHost } from "../editor/image-paste";
import {
  languageData,
  parseLanguageConfiguration,
  type LanguageData,
} from "../editor/language-config";
import { foldsAt } from "../editor/folding";
import {
  editorExtensions,
  type EditorFont,
  foldGutterEffect,
  highlightEffect,
  indentEffect,
  languageDataEffect,
  languageEffect,
  fontEffect,
  lineNumbersEffect,
  menuKeysEffect,
  wrapEffect,
} from "../editor/setup";
import { EMPTY_REGISTRY, languageLabelFor, Registry } from "../extensions/registry";
import { HighlightClient } from "../highlight/client";
import {
  HIGHLIGHT_LIMIT_CHARS,
  workerHighlighting,
  type WorkerHighlighting,
} from "../highlight/extension";
import {
  fixedShortcutHint,
  menuKeymap,
  SETTINGS_FIXED_NAME,
  formatAccelerator,
  shortcutHint,
} from "../shortcuts/keys";
import { ThemeManager } from "../theme/manager";
import { tokenTheme } from "../theme/vscode-theme";
import type { ComparedView } from "../ui/compare";
import {
  askUnsaved,
  confirm,
  giveKeysHomeWith,
  isCompositionKey,
  modalOpen,
  promptText,
} from "../ui/dialogs";
import { h, type Public } from "../ui/dom";
import { MemoList } from "../ui/memo-list";
import { isMemoSort, SORT_ITEMS } from "../ui/memo-order";
import { commandItems } from "../ui/quick-open-match";
import { SearchPanel } from "../ui/search-panel";
import { PLAIN_SCREENS, type Screens } from "../ui/screens";
import type { SettingsSection } from "../ui/settings";
import { SettingsButton } from "../ui/settings-button";
import { UpdateButton } from "../ui/update-button";
import { Sidebar } from "../ui/sidebar";
import { SidebarToggle, tabLead } from "../ui/sidebar-toggle";
import { dragsWindow } from "../ui/window-drag";
import type { StatusBar } from "../ui/status-bar";
import { Store } from "../ui/store";
import type { TabDrag } from "../ui/tab-bar";
import { TrashButton } from "../ui/trash-button";
import { TrashList } from "../ui/trash-list";
import type { Current } from "../ui/versions";
import {
  switcherItems,
  switcherShortcut,
  WorkspaceSwitcher,
  type SwitcherItem,
} from "../ui/workspace-switcher";
import type { LargeTextViewer } from "../viewer/large-text";
import { LINK_OUTSIDE, linkMissing, memoOfLink } from "../viewer/links";
import {
  asksAboutFile,
  CHOOSE_VERSION_FIRST,
  ExternalDoc,
  importExternal,
  MemoDoc,
  TrashDoc,
  type Change,
  type Compared,
  type Doc,
  type DocHost,
  type PlacedDoc,
  type Kept,
} from "./docs";
import {
  copyPath,
  duplicateMemo,
  moveMemo,
  revealFile,
  type ConvenienceHost,
} from "./conveniences";
import {
  COMMAND_NAMES,
  COPY_PATH,
  DUPLICATE,
  memoRowMenu,
  movePick,
  moveTargets,
  paneMenu,
  PIN,
  pinsAll,
  PURGE,
  RENAME,
  RESTORE,
  REVEAL_IN_FINDER,
  tabFileItems,
  TRASH,
  VERSIONS,
  trashRowMenu,
} from "./context-menus";
import {
  duplicatedManyText,
  eachInTurn,
  moveSummary,
  purgeManyQuestion,
  trashSummary,
  untrashSummary,
  type TrashOutcome,
} from "./list-actions";
import { editorFontStack } from "./editor-font";
import { describeError } from "./errors";
import {
  canSplitRect,
  dividersOf,
  dropZone,
  heirOf,
  leaf,
  leafIds,
  neighbor,
  rectsOf,
  removeLeaf,
  resizeAt,
  splitAt,
  type Divider,
  type LayoutNode,
  type Rect,
  type Side,
  type Zone,
} from "./layout";
import { emptyNote, Pane, type PaneHost } from "./pane";
import { claimPlaces, inSession, parseJson, sessionTab, SessionSync } from "./session-sync";
import {
  draggedSidebar,
  OVER_BELOW,
  overSidebarWidth,
  shownSidebarWidth,
  SIDEBAR_WIDTH,
} from "../core/sidebar-width";
import {
  startsCollapsed,
  startsWidth,
  storeCollapsed,
  storedCollapsed,
  storedWidth,
  storeWidth,
} from "./sidebar-state";

export { describeError, ERROR_TEXT } from "./errors";

/** A memo the trash could not take: its tab could not be saved, or a conflict waits. */
export const NOT_TRASHED = "휴지통으로 이동하지 못했습니다. 먼저 메모를 저장하세요.";
/** A trashed memo's tab has no place nor session entry another window could open it from. */
export const NOT_TORN_OFF = "휴지통에 있는 메모는 새 창으로 이동할 수 없습니다";

/** The extensions and grammars that are on, with versions: equal signatures read the same files. */
function extensionSignature(registry: Registry): string {
  const { extensions, grammars } = registry.data;
  return JSON.stringify([
    extensions.map((e) => `${e.id}@${e.version}:${e.enabled}:${e.modified ?? 0}`),
    grammars.map((g) => `${g.extension}/${g.path}`),
  ]);
}

const SESSION_DELAY_MS = 1000;
/** How long another window's changes to the memo list are gathered before one listing. */
const MEMOS_GATHER_MS = 300;

/** How long a window asked to trash a memo it has open may take, for it to count as sent from here. */
const AWAITED_MS = 10_000;

/** One sending of memos to the trash from this window, for 「되돌리기」 to take back. */
interface Sending {
  /** As the trash has them. */
  went: TrashedInfo[];
  /** How many stayed, for want of a save. */
  unsaved: number;
  /** Asked of the windows that have them open, and not in the trash yet. */
  awaited: Set<string>;
  /** Those whose tab was on show here. */
  shown: Set<string>;
}

export const VERSIONS_ONLY_IN_MEMOS = "메모 탭에서만 사용할 수 있습니다";
/** The commands that leave the sidebar over the editor as it is: on the sidebar itself, on a dialog
 * of their own, or on what has the keys. */
const OVER_SIDEBAR = new Set([
  "toggle-sidebar",
  "search-workspace",
  "open-workspace",
  "new-workspace",
  "settings",
  "quick-open",
  "undo",
  "redo",
  "reveal-backups",
  "toggle-wrap",
]);

export const NO_FIND = "이 탭에서는 찾을 수 없습니다";
export const NO_REPLACE = "이 탭에서는 바꿀 수 없습니다";
export const NO_VERSIONS = "이전 버전이 없습니다";
export const TOO_LONG_TO_COMPARE = "파일이 커서 비교할 수 없습니다";
export const NOT_COMPARABLE = "파일을 텍스트로 열 수 없어 비교할 수 없습니다";
export const TOO_NARROW_TO_SPLIT = "창이 좁아 분할할 수 없습니다";
export const NOT_MOVED_WITH_BANNER =
  "새 창으로 이동하지 못했습니다. 메모 위의 알림을 먼저 처리하세요.";
export const NOT_MOVED_TO_NEW_WINDOW = "새 창으로 이동하지 못했습니다. 먼저 메모를 저장하세요.";
/** 「탭을 새 창으로 이동」: an item of the window menu and of a tab's context menu. */
export const MOVE_TAB_TO_NEW_WINDOW = "move-tab-to-new-window";
const SPLIT_TAB_ITEMS: { id: string; text: string; side: Side }[] = [
  { id: "split-tab-left", text: "왼쪽으로 분할", side: "left" },
  { id: "split-tab-right", text: "오른쪽으로 분할", side: "right" },
  { id: "split-tab-top", text: "위로 분할", side: "top" },
  { id: "split-tab-bottom", text: "아래로 분할", side: "bottom" },
];
const NO_WAY_BACK = "되돌릴 수 없습니다.";
const NEW_WORKSPACE_NAME = "새 워크스페이스";

/** Where a dragged tab would go: a place in a pane's tab bar, or a zone of a pane's body — the
 * whole pane, or a side split off for it. */
type DropTarget = { pane: Pane; index: number } | { pane: Pane; zone: Zone } | null;
/** What a dragged tab is over (`AppController.dropTarget`): a pane's tab bar, whose preview says
 * the place in it, or a zone of a pane's body. */
type DropOver = { pane: Pane; bar: true } | { pane: Pane; zone: Zone } | null;

/** The leaf a drop mask stands for while it asks the layout where a split would put a new pane. */
const MASK_ID = "drop-mask";

const sameTab = (a: TabRef, b: TabRef) =>
  a.kind === "memo"
    ? b.kind === "memo" && a.id === b.id
    : b.kind === "external" && a.path === b.path;

/** The place a session entry stands for among every window's tabs. */
const refOf = (tab: SessionTab): TabRef =>
  tab.kind === "memo" ? { kind: "memo", id: tab.memoId } : { kind: "external", path: tab.path };

/** What a flush round is told about `count` tabs whose text is in no file; the native side's
 * question shows it (`ask_blocked` in src-tauri/src/app/lifecycle.rs). */
const unsavedMemos = (count: number) => `저장하지 못한 메모 ${count}개`;

/** The tab's text is in no file until a flush writes it: typed since the last write, or kept by
 * a save that failed. The 「내 버전」 of a conflict nobody answered is among the first: a memo's
 * conflict is raised only over unsaved text (`MemoDoc.outsideModified`, and `saveRefused` for the
 * save that met the other app's text first), which no save writes while it is open. */
const heldInMemory = (doc: Doc) => doc.unwritten || doc.saveFailed;

/** A pane this near the editing area's left or top edge (a fraction of it) is at that edge. */
const EDGE = 1e-9;

/** The session's tree with `ids` for its panes, depth first. */
function layoutOf(node: SessionNode, ids: readonly string[]): LayoutNode {
  let next = 0;
  const walk = (each: SessionNode): LayoutNode =>
    isSessionPane(each)
      ? leaf(ids[next++])
      : {
          kind: "split",
          axis: each.axis,
          children: each.children.map(walk),
          shares: [...each.shares],
        };
  return walk(node);
}

/** Puts `el` at `rect` of the editing area. A boundary's grip leaves its thin side (`thin`) to the
 * style. */
function place(el: HTMLElement, rect: Rect, thin?: "width" | "height"): void {
  const percent = (fraction: number) => `${fraction * 100}%`;
  el.style.left = percent(rect.x);
  el.style.top = percent(rect.y);
  el.style.width = thin === "width" ? "" : percent(rect.width);
  el.style.height = thin === "height" ? "" : percent(rect.height);
}

/** Follows a press on the grip `el` until it is let go: `move` for each move with the button down,
 * then `end`, once. The release out of the window may never arrive (as `tab-bar.ts` follows a tab):
 * a move with no button down, the window's blur and a lost capture end the press too. Returns what
 * ends it early. */
function followPress(
  el: HTMLElement,
  down: PointerEvent,
  move: (event: PointerEvent) => void,
  end: () => void,
): () => void {
  const listening = new AbortController();
  const stop = () => {
    if (listening.signal.aborted) return;
    listening.abort();
    end();
  };
  const ours = (event: PointerEvent) => event.pointerId === down.pointerId;
  const options = { signal: listening.signal };
  // Captured, the moves come to `el` — over a viewer's frame too — and go up to the window.
  el.setPointerCapture(down.pointerId);
  window.addEventListener(
    "pointermove",
    (event) => {
      if (!ours(event)) return;
      if (event.buttons === 0) return stop();
      move(event);
    },
    options,
  );
  for (const type of ["pointerup", "pointercancel"] as const)
    window.addEventListener(type, (event) => ours(event) && stop(), options);
  el.addEventListener("lostpointercapture", (event) => ours(event) && stop(), options);
  window.addEventListener("blur", stop, options);
  return stop;
}

/** One workspace window: the sidebar with its workspace switcher, the status bar, menu actions, opening and
 * closing tabs, the session and the places its tabs hold. Each editor pane — its tabs, tab bar and
 * editor area — is a `Pane`; the session is read and written by `SessionSync`. */
export class AppController implements DocHost, PaneHost {
  readonly writes = new WriteScheduler((_key, error) => this.report(error));
  /** The window's panes in the order of `layout`'s leaves (depth first); at least one. */
  readonly panes: Pane[];
  /** The pane the keys, the menu, the memo list and the status bar act on. */
  focused: Pane;
  /** The window wrote its tabs to close or to switch its workspace (`leave`). */
  leaving = false;
  /** What had the keys outside the panes as the window left — the search box, the memo list's
   * filter — for `stay` to give them back to. */
  private keysBeforeLeaving: HTMLElement | null = null;
  /** How the panes share the editing area (`layout.ts`); its leaves are the panes' ids. */
  private layout: LayoutNode;
  /** The boundaries between the panes as `layoutPanes` last put them, and their grips. */
  private boundaries: Divider[] = [];
  private readonly grips: HTMLElement[] = [];
  private readonly panesEl = h("div", { class: "panes" });
  /** Where a tab dragged over a pane's body would land; in `panesEl` only while it is shown. */
  private readonly dropMask = h("div", { class: "drop-mask" });
  registry = new Registry(EMPTY_REGISTRY);
  readonly theme: ThemeManager;
  readonly highlight = new HighlightClient(
    new Worker(new URL("../highlight/worker.ts", import.meta.url), { type: "module" }),
    () => this.registry,
    (ext, path) => this.backend.readExtensionFile(ext, path),
  );
  /** Open settings screens listen here: the backend takes one config handler per window. */
  private settingsOpen = false;
  /** The section the settings screen showed last; the window forgets it as it closes. */
  private settingsSection: SettingsSection = "general";
  private versionsOpen = false;
  /** 「비교…」 is opening or open. */
  private comparing = false;
  /** Dialogs that show a document follow its changes (`followDoc`). */
  private readonly docListeners = new Set<(doc: Doc, change: Change) => void>();
  readonly compare: DocHost["compare"];
  /** `extensionSignature` of the registry the caches were filled from. */
  private extensionSet = "";
  /** The settings as of the last config change; the editor reads its options from here. */
  private settings: Settings = {
    theme: { mode: "auto" },
    extensions: { disabled: [], precedence: "user" },
    editor: DEFAULT_EDITOR_SETTINGS,
    updates: { autoCheck: true, channel: "stable" },
    sidebar: { preview: true, sort: "modified-desc" },
    trash: { retentionDays: 60 },
  };
  /** The app commands' shortcuts as of the last config change; the hints that name one read it.
   * Null until it is first read (a failed first read too: the empty panes then show no hint). */
  private shortcuts: ShortcutTable | null = null;
  /** The font the editors were last given (`fontEffect`). */
  private appliedFont: EditorFont | null = null;
  /** The editor settings the open tabs have. */
  private appliedEditor: EditorSettings = DEFAULT_EDITOR_SETTINGS;
  private settingsReads = 0;
  /** The editors' bindings for the app shortcuts that are editor keys too (`menuKeymap`). */
  private menuKeys: KeyBinding[] = [];
  private readonly configListeners = new Set<() => void>();
  /** The settings screen's 워크스페이스 section, while it is open: it hears the list change as the
   * switcher does. */
  private readonly workspaceListeners = new Set<() => void>();
  /** The language-configuration reads by file, settled once a failure has been warned about
   * (public: the UI tests wait for them). */
  readonly languageConfigs = new Map<string, Promise<LanguageData>>();
  /** Each tab's document in the highlight worker, kept from tab switch to tab switch. */
  private readonly highlights = new Map<Doc, { key: string; highlighting: WorkerHighlighting }>();
  /** The place each open tab holds among every window's tabs (`Backend.claimTabs`): what it was
   * claimed as, which a memo saved under a new ID no longer is. */
  private readonly held = new Map<Doc, TabRef>();
  private session!: SessionSync;
  private deviceId = "";
  /** Session writes wait until the restored tabs are in place. */
  private restoring = true;
  /** Tabs handed to this window while it restores (`onAdopt`): a restore neither shows a tab nor
   * writes the session, so they are adopted once it is done. */
  private pendingAdopts: { tab: SessionTab; x: number; y: number }[] = [];
  /** Tabs handed to this window being adopted once its restore is done (`adoptTab`): a round
   * waits for them before it lets go of the window's tabs (`onFlush`). */
  private readonly adopting = new Set<Promise<void>>();
  /** A memo listing has come through. The session is restored only after one: without the memos
   * its memo tabs have nothing to stand for, and a session written then would drop them. */
  private memosLoaded = false;
  /** Another window's change to the memo list is waiting to be read (`MEMOS_GATHER_MS`). */
  private memosChangedSoon: number | null = null;
  /** Numbers the memo list's content filters (`findInMemos`). */
  private memoFilters = 0;
  private readonly memoList: MemoList;
  private readonly searchPanel: SearchPanel;
  private readonly switcher: Public<WorkspaceSwitcher>;
  private readonly trashList: TrashList;
  private readonly trashButton: Public<TrashButton>;
  /** Numbers the trash's reads: only the latest one's answer is shown. */
  private trashReads = 0;
  /** Another window's change to the trash is waiting to be read (`MEMOS_GATHER_MS`). */
  private trashChangedSoon: number | null = null;
  /** Goes by the menu item's id, so `showSettings`'s one-screen guard holds for it too. */
  private readonly settingsButton: Public<SettingsButton>;
  private readonly updateButton: Public<UpdateButton>;
  private readonly collapseButton: Public<SidebarToggle>;
  private readonly expandButton: Public<SidebarToggle>;
  /** In front of the top left pane's tab bar (`layoutPanes`); shown while the sidebar is
   * collapsed. */
  private readonly lead: HTMLElement;
  private readonly sidebar: Sidebar;
  /** What the switcher lists, for ⌃1 – ⌃9. */
  private switcherList: SwitcherItem[] = [];
  /** The folder of the workspace the window shows. */
  private workspacePath = "";
  /** Its name as the window opened it: the button keeps it when the list leaves the workspace out
   * (a new root lists only its own). */
  private workspaceName = "";
  private readonly statusBar: Public<StatusBar>;
  /** Numbers the panes of this window, for their ids. */
  private paneCount = 0;
  /** Numbers the large text searches of this window (`PaneHost.nextTextSearch`). */
  private searches = 0;
  /** Numbers the workspace searches of this window, apart from `searches`: the backend keeps one
   * of each running. Starts at 1 — 0 is `cancelWorkspaceSearch`'s. */
  private workspaceSearches = 0;
  /** The tabs that have had their first colours (`open-first-tokens`) — a timing mark,
   * tests/measure/perf.md. */
  private readonly coloured = new Set<string>();
  /** Marks are sent only when the app keeps them (`TOTE_PERF=1`); asked once as the window starts. */
  private perf: PerfConfig = { enabled: false, search: null };
  /** What the native side told the page about its window before it ran. */
  private readonly windowStart: WindowStart;
  /** The sidebar's width as the window keeps it (session, `sidebar-state.ts`); a window too narrow
   * for it shows less (`showSidebarWidth`). */
  private sidebarWidth: number = SIDEBAR_WIDTH.default;
  /** Whether the window keeps its sidebar collapsed (session, `sidebar-state.ts`). In a narrow
   * window, which shows none until asked, that is what it goes back to once it is wide. */
  private keptCollapsed = false;
  /** The window is too narrow for the sidebar's column, which is over the editor then. */
  private narrow = false;
  /** The last sending to the trash from this window. */
  private sending: Sending | null = null;
  /** The workspace is listed, and has no memo. */
  private noMemos = false;
  /** The keys of 빠른 메모, as written; read only while an empty pane names them. */
  private quickNoteKeys: string | null = null;
  /** Under the sidebar over the editor: the rest of the window, dimmed. A press there puts it away. */
  private readonly scrim = h("div", { class: "sidebar-scrim", hidden: true });
  /** Ends the drag of the sidebar's grip under way, if one is. */
  private endSidebarDrag: (() => void) | null = null;

  constructor(
    root: HTMLElement,
    readonly backend: Backend,
    readonly screens: Screens = PLAIN_SCREENS,
  ) {
    // Not field initializers: those run before the parameter properties are assigned.
    const { openCompare } = screens;
    if (openCompare) this.compare = (doc) => this.showCompared(doc, openCompare);
    this.theme = new ThemeManager(backend, () => this.registry);
    this.memoList = new MemoList(
      {
        open: (id) => this.openMemo(id),
        menu: (ids, at) => this.memoMenu(ids, at).catch((error: unknown) => this.report(error)),
        trash: (ids) => this.trashMemos(ids).catch((error: unknown) => this.report(error)),
        toEditor: () => this.toEditor(),
        create: () => void this.onMenu("new-memo"),
        sort: () => void this.sortMenu().catch((error: unknown) => this.report(error)),
        openAt: (id, line, column) =>
          this.openMatch(id, line, column).catch((error: unknown) => this.report(error)),
        // The query in both normalization forms: a file of either holds the match (`literal_any`).
        find: (query) =>
          this.backend.findInMemos(
            [...new Set([query.normalize("NFC"), query.normalize("NFD")])],
            ++this.memoFilters,
          ),
        cancelFind: () =>
          void this.backend.cancelMemoFilter().catch((error: unknown) => console.warn(error)),
        emptied: (none) => {
          this.noMemos = none;
          this.showEmptyPanes();
          if (none) void this.loadQuickNoteKeys();
        },
      },
      screens.listControls,
    );
    this.searchPanel = new SearchPanel(
      {
        search: (query, onEvent) =>
          this.backend.searchWorkspace(query, ++this.workspaceSearches, onEvent),
        cancel: () =>
          void this.backend.cancelWorkspaceSearch().catch((error: unknown) => console.warn(error)),
        open: (id, line, column) =>
          void this.openMatch(id, line, column).catch((error: unknown) => this.report(error)),
        onEscape: () => this.closeSearch(),
        onBack: (keys) => {
          this.showMemoList();
          if (keys) this.memoList.focus();
        },
        mark: (name) => this.mark(name),
      },
      screens.searchControls,
    );
    this.switcher = screens.switcher({
      pick: (item) => void this.switchTo(item.path),
      create: () => void this.newWorkspace(),
      manage: () =>
        void this.showSettings("workspaces").catch((error: unknown) => this.report(error)),
    });
    this.trashList = new TrashList(
      {
        open: (id) => this.openTrashed(id).catch((error: unknown) => this.report(error)),
        menu: (ids, at) => this.trashMenu(ids, at).catch((error: unknown) => this.report(error)),
        purge: (ids) => this.purgeMany(ids).catch((error: unknown) => this.report(error)),
        toEditor: () => this.toEditor(),
        back: () => this.showMemoList(),
        empty: () => void this.emptyTrash().catch((error: unknown) => this.report(error)),
      },
      screens.listControls,
    );
    this.trashButton = screens.trashButton(
      () => void this.toggleTrash().catch((error: unknown) => this.report(error)),
    );
    this.settingsButton = screens.settingsButton(() => void this.onMenu("settings"));
    this.updateButton = screens.updateButton(
      () => void this.openCurrentUpdate().catch((error: unknown) => this.report(error)),
      (shown) => this.expandButton.setUpdate(shown),
    );
    this.collapseButton = screens.sidebarToggle("collapse", () => this.setSidebarCollapsed(true));
    this.expandButton = screens.sidebarToggle("expand", () => this.setSidebarCollapsed(false));
    this.lead = tabLead(this.expandButton);
    this.sidebar = new Sidebar(
      this.collapseButton,
      this.switcher,
      this.memoList,
      this.searchPanel,
      this.trashList,
      this.settingsButton,
      this.trashButton,
      this.updateButton,
    );
    this.statusBar = screens.statusBar();
    this.windowStart = backend.windowStart();
    // Before the first frame, so the top row is never drawn the other way first.
    document.documentElement.classList.toggle("mac-titlebar", this.windowStart.macTitlebar);
    // In macOS full screen the traffic lights are gone: so is their room in the top line.
    if (this.windowStart.macTitlebar)
      backend.onFullscreen((on) => document.documentElement.classList.toggle("fullscreen", on));
    // The rest of the top line drags the window: the panes' tab bars do so themselves (`Pane`).
    const offButtons = (target: Element) => !target.closest("button");
    const onMac = () => this.windowStart.macTitlebar;
    dragsWindow(this.sidebar.head, {
      isFree: offButtons,
      canDrag: onMac,
      start: () => this.dragWindow(),
      onDouble: () =>
        void this.backend.toggleWindowZoom().catch((error: unknown) => this.report(error)),
    });
    dragsWindow(this.lead, { isFree: offButtons, canDrag: onMac, start: () => this.dragWindow() });
    // Likewise, and without the slide. Kept at once, so a page this window loads next — a switch
    // reloads it — starts from the state it has now rather than from its start value.
    const { label } = this.windowStart;
    const collapsed = startsCollapsed(
      this.windowStart,
      storedCollapsed(() => sessionStorage, label),
    );
    this.keptCollapsed = collapsed;
    storeCollapsed(() => sessionStorage, label, collapsed);
    this.sidebarWidth = startsWidth(
      this.windowStart,
      storedWidth(() => sessionStorage, label),
    );
    storeWidth(() => sessionStorage, label, this.sidebarWidth);
    this.focused = this.makePane();
    this.panes = [this.focused];
    // A dialog with nothing to give the keys back to: the focused pane's editor, or the pane.
    giveKeysHomeWith(() => (this.isOver ? this.focusSidebar() : this.focused.takeKeys()));
    this.layout = leaf(this.focused.id);
    this.panesEl.append(this.focused.el);
    this.syncPanes();
    root.replaceChildren(
      this.sidebar.el,
      h("main", { class: "main" }, this.panesEl, this.statusBar.el),
      this.sidebarGrip(),
      this.scrim,
    );
    this.fitSidebar(this.tooNarrow());
    window.addEventListener("resize", () => this.onResize());
    this.scrim.addEventListener("click", () => this.showOver(false));
    this.putAwayOnEscape();
  }

  private tooNarrow(): boolean {
    return this.screens.sidebarOver === true && window.innerWidth < OVER_BELOW;
  }

  private onResize(): void {
    const narrow = this.tooNarrow();
    if (narrow !== this.narrow) this.fitSidebar(narrow);
    // A drag sets the width itself, and keeps it as the pointer leaves it.
    else if (!document.documentElement.classList.contains("sidebar-resizing"))
      this.showSidebarWidth(this.sidebarWidth);
  }

  /** Lays the sidebar out for a narrow window, out of sight until asked for, or for one wide enough
   * for its column, as the window keeps it. At once: a window dragged to and fro over the edge would
   * have it slide each time. */
  private fitSidebar(narrow: boolean): void {
    this.endSidebarDrag?.();
    this.narrow = narrow;
    const root = document.documentElement;
    root.classList.remove("sidebar-animates");
    root.classList.toggle("sidebar-over", narrow);
    this.hideSidebar(narrow || this.keptCollapsed);
    this.holdOffPanes(false);
    this.showSidebarWidth(this.sidebarWidth);
  }

  /** Draws the sidebar or takes it out of sight and reach; keys that were in it go to the pane. */
  private hideSidebar(hidden: boolean): void {
    const keys = this.sidebar.el.contains(document.activeElement);
    document.documentElement.classList.toggle("sidebar-collapsed", hidden);
    this.sidebar.el.inert = hidden;
    if (hidden && keys) this.focused.takeKeys();
  }

  /** While the sidebar is over them the panes and the status bar take no key and no press: one meant
   * for the list must not land in the memo under it. Not by `main` itself, which the dialogs hold
   * off and give back in their own time. */
  private holdOffPanes(held: boolean): void {
    this.panesEl.inert = held;
    this.statusBar.el.inert = held;
    this.scrim.hidden = !held;
  }

  /** The sidebar is over the editor now. */
  private get isOver(): boolean {
    return this.narrow && !this.sidebarCollapsed;
  }

  /** Brings the sidebar over the editor, with the keys in what it lists, or puts it away, with the
   * keys in the editor. Not kept: a narrow window starts without it each time. */
  private showOver(open: boolean): void {
    if (open === this.isOver) return;
    this.holdOffPanes(open);
    this.hideSidebar(!open);
    if (open) this.focusSidebar();
    else this.focused.takeKeys();
  }

  private focusSidebar(): void {
    const lists = { memos: this.memoList, search: this.searchPanel, trash: this.trashList };
    lists[this.sidebar.shown].focus();
  }

  /** The keys to the focused pane's tab, from a list in the sidebar. */
  private toEditor(): void {
    this.showOver(false);
    this.focused.takeKeys();
  }

  /** Escape puts the sidebar over the editor away, when nothing nearer takes it: a menu or a dialog
   * over it, a composition, or the search field, which empties first. */
  private putAwayOnEscape(): void {
    let emptied = false;
    // The field is empty already by the time the press reaches the window.
    this.sidebar.el.addEventListener(
      "keydown",
      ({ target }) => {
        emptied = target instanceof HTMLInputElement && target.type === "search" && !!target.value;
      },
      true,
    );
    window.addEventListener("keydown", (event) => {
      const mine = !emptied;
      emptied = false;
      if (event.key !== "Escape" || !this.isOver || !mine) return;
      if (event.defaultPrevented || isCompositionKey(event) || modalOpen()) return;
      event.preventDefault();
      this.showOver(false);
    });
  }

  /** Whether the sidebar is collapsed (public: the UI tests read it). */
  get sidebarCollapsed(): boolean {
    return document.documentElement.classList.contains("sidebar-collapsed");
  }

  /** Collapses the sidebar to nothing, or brings it back. Out of the keys' and the accessibility
   * tree's reach while collapsed; keys that were in it go to the focused pane, and keys on the
   * lead, hidden once expanded, go to the collapse button. The column slides from the first call
   * on, never as the window is first drawn. The window keeps the state, in its session too. A drag
   * of the grip under way ends first: the toggle wins over it. */
  setSidebarCollapsed(collapsed: boolean): void {
    if (this.narrow) return this.showOver(!collapsed);
    this.endSidebarDrag?.();
    this.collapseSidebar(collapsed);
  }

  /** `setSidebarCollapsed`, leaving a drag of the grip — which calls it — to go on. */
  private collapseSidebar(collapsed: boolean): void {
    const root = document.documentElement;
    const keysOnLead = !collapsed && this.lead.contains(document.activeElement);
    root.classList.add("sidebar-animates");
    this.keptCollapsed = collapsed;
    this.hideSidebar(collapsed);
    if (keysOnLead) this.collapseButton.focus();
    storeCollapsed(() => sessionStorage, this.windowStart.label, collapsed);
    this.saveSessionSoon();
  }

  toggleSidebar(): void {
    this.setSidebarCollapsed(!this.sidebarCollapsed);
  }

  /** Lays the sidebar out `width` wide, or as wide as the window allows; over the editor it has a
   * width of its own. */
  private showSidebarWidth(width: number): void {
    const shown = this.narrow
      ? overSidebarWidth(window.innerWidth)
      : shownSidebarWidth(width, window.innerWidth);
    document.documentElement.style.setProperty("--sidebar-width", `${shown}px`);
  }

  /** Keeps `width` as the sidebar's, in the window's session too, and lays it out. */
  private keepSidebarWidth(width: number): void {
    this.showSidebarWidth(width);
    if (width === this.sidebarWidth) return;
    this.sidebarWidth = width;
    storeWidth(() => sessionStorage, this.windowStart.label, width);
    this.saveSessionSoon();
  }

  /** The grip on the sidebar's right edge (spec 「사이드바 너비 조절」). Dragged, the sidebar is as
   * wide as the pointer says, at once, but never below 200px; below 150px it collapses as the
   * toggle collapses it, and comes back at 200px once the pointer is back at 150px. Let go, the
   * width is kept — collapsed, the one from before the drag stays for the next expand. A double
   * click goes back to 240px. */
  private sidebarGrip(): HTMLElement {
    const el = h("div", { class: "sidebar-divider" });
    el.addEventListener("pointerdown", (down) => {
      if (down.button !== 0 || this.sidebarCollapsed) return;
      down.preventDefault();
      const root = document.documentElement;
      const before = this.sidebarWidth;
      const from = shownSidebarWidth(before, window.innerWidth);
      let width = from;
      root.classList.add("sidebar-resizing");
      const move = (event: PointerEvent) => {
        // A dialog opened under the drag (a menu command, the update window): the rest of the
        // window is the dialog's to hold off, the sidebar's inert with it, so the drag is over.
        if (modalOpen()) return this.endSidebarDrag?.();
        const dragged = draggedSidebar(from + event.clientX - down.clientX, window.innerWidth);
        if (dragged.collapsed) {
          if (this.sidebarCollapsed) return;
          this.collapseSidebar(true);
          width = from;
          this.showSidebarWidth(before);
          return;
        }
        if (this.sidebarCollapsed) this.collapseSidebar(false);
        width = dragged.width;
        root.style.setProperty("--sidebar-width", `${width}px`);
      };
      const end = () => {
        this.endSidebarDrag = null;
        // A press that moved nothing keeps a width the window is too narrow to show; the window
        // may have changed under it all the same.
        if (width !== from) this.keepSidebarWidth(width);
        else this.showSidebarWidth(this.sidebarWidth);
        // The last move's width, or collapse, takes hold before the slide comes back: let go in the
        // same frame, it would slide there.
        void getComputedStyle(document.body).gridTemplateColumns;
        root.classList.remove("sidebar-resizing");
      };
      this.endSidebarDrag = followPress(el, down, move, end);
    });
    el.addEventListener("dblclick", () => this.keepSidebarWidth(SIDEBAR_WIDTH.default));
    return el;
  }

  /** The focused pane's editor (the UI tests drive it). */
  get view(): EditorView {
    return this.focused.view;
  }

  /** The large text viewer on show in the focused pane (public: the UI tests call `goToLine`). */
  get largeText(): { doc: Doc; viewer: LargeTextViewer; owner: string } | null {
    return this.focused.largeText;
  }

  /** Every open tab of the window, pane by pane. */
  private get docs(): Doc[] {
    return this.panes.flatMap((pane) => pane.tabs.list);
  }

  /** The pane showing `doc`: the focused one for a tab not in a pane yet. */
  private paneOf(doc: Doc): Pane {
    return this.panes.find((pane) => pane.tabs.list.includes(doc)) ?? this.focused;
  }

  viewOf(doc: Doc): EditorView {
    return this.paneOf(doc).view;
  }

  async settle(doc: Doc): Promise<void> {
    if (!this.docs.includes(doc)) return;
    const pane = this.paneOf(doc);
    if (doc === pane.tabs.active) await pane.settle();
  }

  private memoTab(id: string): MemoDoc | undefined {
    for (const pane of this.panes) {
      const doc = pane.tabs.memo(id);
      if (doc) return doc;
    }
    return undefined;
  }

  private externalTab(path: string): ExternalDoc | undefined {
    for (const pane of this.panes) {
      const doc = pane.tabs.external(path);
      if (doc) return doc;
    }
    return undefined;
  }

  private trashedTab(id: string): TrashDoc | undefined {
    for (const pane of this.panes) {
      const doc = pane.tabs.trashed(id);
      if (doc) return doc;
    }
    return undefined;
  }

  private isActive(doc: Doc): boolean {
    return this.paneOf(doc).tabs.active === doc;
  }

  statusOf(pane: Pane): Public<StatusBar> | null {
    return pane === this.focused ? this.statusBar : null;
  }

  showing(pane: Pane, doc: Doc | null): void {
    if (pane !== this.focused) return;
    this.memoList.setActive(doc instanceof MemoDoc ? doc.info.id : null);
    this.trashList.setActive(doc instanceof TrashDoc ? doc.info.id : null);
    if (doc) this.showLanguage(doc);
    else this.statusBar.setLanguage("");
  }

  nextTextSearch(): number {
    return ++this.searches;
  }

  async start(): Promise<void> {
    // Before the page counts as started: from then on the native side sends this window the tabs
    // let go over it, and an event no one listens for is gone. Until the restore is done they
    // wait (`pendingAdopts`), so all the handler needs is there from the start.
    await this.backend.onAdopt((json, x, y) => {
      const tab = parseTab(parseJson(json));
      if (!tab) this.report(new Error(`not a tab: ${json}`));
      else if (this.restoring) this.pendingAdopts.push({ tab, x, y });
      else {
        const adopted: Promise<void> = this.adoptTab(tab, x, y)
          .catch((error: unknown) => this.report(error))
          .finally(() => this.adopting.delete(adopted));
        this.adopting.add(adopted);
      }
    });
    const first = Promise.all([
      // The first call of a page: after a switch it lets the window write again
      // (`AppCore::page_started`). The switcher and ⌃1–⌃9 are wired after it, so an old page has
      // always made it before its window switches.
      this.backend.workspaceInfo(),
      // A mark must never be what fails a window.
      this.backend.perfConfig().catch(() => this.perf),
    ]);
    // Alongside everything up to the session: the empty panes show no hint until it is read.
    const shortcutsRead = this.loadShortcuts().then((changed) => {
      if (changed) this.shortcutsChanged();
    });
    const [info, perf] = await first;
    this.perf = perf;
    this.deviceId = info.deviceId;
    this.workspacePath = info.path;
    this.workspaceName = info.name;
    document.title = info.title;
    void this.refreshSwitcher();
    void this.refreshTrash();
    this.backend.onWorkspacesChanged(() => {
      void this.refreshSwitcher();
      for (const listener of this.workspaceListeners) listener();
    });
    // In the capture phase: the editor and the dialogs see the keys after this.
    document.addEventListener(
      "keydown",
      (event) => {
        const index = switcherShortcut(event);
        const item = index === null ? undefined : this.switcherList[index];
        // A window that answered a close or a switch has no tabs left to write; a dialog keeps the
        // window until it is answered.
        if (!item || this.leaving || modalOpen()) return;
        event.preventDefault();
        event.stopPropagation();
        void this.switchTo(item.path);
      },
      true,
    );
    await this.loadRegistry();
    await Promise.all([this.loadSettings(), shortcutsRead]);
    this.appliedEditor = this.settings.editor;
    this.applyEditorFont();
    // The rest of the editor settings are read as each tab's state is made (`extensions`).
    this.statusBar.setCharCount(this.settings.editor.charCount);
    this.extensionSet = extensionSignature(this.registry);
    this.backend.onConfigChanged(() => void this.onConfigChanged());
    this.theme.onChange((active) => {
      this.screens.onTheme?.(active);
      if (active.theme) void this.highlight.setTheme(tokenTheme(active.theme));
      for (const pane of this.panes) pane.setViewerTheme(active.variables);
    });
    await this.theme.start();
    this.session = new SessionSync(
      this.backend,
      () => ({
        layout: this.layout,
        panes: new Map(this.panes.map((pane) => [pane.id, pane])),
        focusedPane: this.panes.indexOf(this.focused),
        sidebarCollapsed: this.keptCollapsed,
        sidebarWidth: this.sidebarWidth,
      }),
      this.deviceId,
      (id) => this.memoList.get(id),
      (memo) => new MemoDoc(this, memo),
      (path) => new ExternalDoc(this, path),
    );
    this.backend.onMenu((id) => void this.onMenu(id));
    this.backend.onFlush((id, goal) => void this.onFlush(id, goal));
    this.backend.onStay(() => this.stay());
    this.backend.onPending(() => void this.drainPending());
    // A Markdown memo's editor under the drop takes its images first (image paste spec).
    this.backend.onFileDrop(
      (paths, at) => void this.openExternals(at ? takeDroppedImages(paths, at) : paths),
    );
    this.backend.onOutsideChange((change) => void this.onOutside(change));
    this.backend.onMemosChanged(() => this.memosChanged());
    this.backend.onReveal((tab) => void this.reveal(tab));
    this.backend.onTrashChanged(() => this.trashChanged());
    // Another window trashes a memo this one has open: it is saved and closed here, then trashed.
    this.backend.onTrashRequest(
      (id) => void this.trashMemo(id).catch((error: unknown) => this.report(error)),
    );
    // The same for a memo another window moves to another workspace.
    this.backend.onMoveRequest(
      (id, workspace) =>
        void moveMemo(this.conveniences, id, workspace).catch((error: unknown) =>
          this.report(error),
        ),
    );
    // A window losing focus is a tab losing focus (spec 「저장」), and hidden windows barely run
    // timers — so write now rather than when the timer fires.
    window.addEventListener("blur", () => {
      void this.focused.tabs.active?.leave();
      // A click in a viewer's frame sends no mousedown here, only the focus into the frame: the
      // pane holding the frame becomes the focused one. The frame has the focus a tick later.
      setTimeout(() => {
        const frame = document.activeElement;
        if (!(frame instanceof HTMLIFrameElement)) return;
        const pane = this.panes.find((each) => each.el.contains(frame));
        if (pane) void this.focusOn(pane);
      }, 0);
    });
    window.addEventListener("focus", () => {
      void this.refreshMemos();
      void this.refreshTrash();
      void this.refreshSwitcher();
      // A first read that failed left the empty panes without their hint: read it again.
      if (!this.shortcuts) void this.loadShortcuts().then((c) => c && this.shortcutsChanged());
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) void this.flushAll(false);
    });
    // Restores the session if it lists the memos; else the next listing that does (focus).
    await this.refreshMemos();
    // Memos are markdown: the first ⌘N then finds its grammars in the worker already.
    const markdown = this.registry.language("markdown");
    if (markdown) this.highlight.preload(markdown);
    this.mark("app-ready");
    // A measurement run's search (TOTE_PERF_SEARCH), run as if typed into the panel.
    const search = this.perf.search;
    if (search) {
      this.sidebar.show("search");
      this.searchPanel.run(search.query, search.regex);
    }
  }

  private async restoreSession(): Promise<void> {
    const restored = await this.session.restore();
    // A pane for each of the session's, in its order; the window's own come first.
    const panes = restored.panes.map((_, index) => this.panes[index] ?? this.makePane());
    for (const pane of panes) if (!this.panes.includes(pane)) this.panesEl.append(pane.el);
    let layout = layoutOf(
      restored.layout,
      panes.map((pane) => pane.id),
    );
    // Split before the session was read: those panes stay, on the right.
    for (const extra of this.panes.slice(panes.length))
      layout = splitAt(layout, leafIds(layout).at(-1)!, "right", extra.id);
    this.arrange(layout, panes);
    restored.panes.forEach(({ tabs }, index) => {
      for (const doc of tabs) {
        panes[index].tabs.push(doc);
        this.held.set(doc, doc.tabRef);
      }
    });
    this.setFocused(panes[restored.focusedPane]);
    this.syncPanes();
    // Each pane shows its active tab; only the focused one takes the keys.
    await Promise.all(
      restored.panes.map(({ active }, index) => {
        const pane = panes[index];
        if (active) return pane.activate(active);
        pane.renderTabs();
        return undefined;
      }),
    );
    this.restoring = false;
    // The window keeps the state it started with (`sidebar-state.ts`); a session saying otherwise
    // — the one of the workspace a switch came to — is written again.
    if (
      restored.sidebarCollapsed !== this.keptCollapsed ||
      restored.sidebarWidth !== this.sidebarWidth
    )
      this.saveSessionSoon();
    this.markNextFrame("restore-done");
    // Counted among the tabs being adopted from the moment the restore is done, in the same step:
    // a round answered while they are still being placed waits for them (`onFlush`).
    const adopted: Promise<void> = (async () => {
      for (const { tab, x, y } of this.pendingAdopts.splice(0))
        await this.adoptTab(tab, x, y).catch((error: unknown) => this.report(error));
    })().finally(() => this.adopting.delete(adopted));
    this.adopting.add(adopted);
    await adopted;
  }

  private async loadRegistry(): Promise<void> {
    try {
      this.registry = new Registry(await this.backend.extensionRegistry());
    } catch (error) {
      this.report(error);
    }
  }

  /** A failed read keeps what the editor has (or, at the start, the defaults). */
  private async loadSettings(): Promise<void> {
    const mine = ++this.settingsReads;
    try {
      const settings = await this.backend.settings();
      if (mine !== this.settingsReads) return;
      this.settings = settings;
      this.memoList.setSort(this.settings.sidebar.sort);
      this.memoList.setPreview(this.settings.sidebar.preview);
      this.trashList.setRetention(this.settings.trash.retentionDays);
      if (this.noMemos) void this.loadQuickNoteKeys();
    } catch (error) {
      this.report(error);
    }
  }

  /** Whether the table read is another than the one there was. A failed read keeps that one. */
  private async loadShortcuts(): Promise<boolean> {
    try {
      const table = await this.backend.shortcutTable();
      const changed = JSON.stringify(table) !== JSON.stringify(this.shortcuts);
      this.shortcuts = table;
      return changed;
    } catch (error) {
      this.report(error);
      return false;
    }
  }

  shortcutHint(id: string): string | null | undefined {
    return this.shortcuts ? shortcutHint(this.shortcuts, id) : undefined;
  }

  emptyNote(): string | null {
    return this.noMemos ? emptyNote(this.quickNoteKeys) : null;
  }

  private showEmptyPanes(): void {
    for (const pane of this.panes) if (pane.tabs.list.length === 0) pane.showEmptyText();
  }

  /** The keys of 빠른 메모, which an empty pane names while there is no memo. Ones macOS has not taken
   * start nothing, and are not named. */
  private async loadQuickNoteKeys(): Promise<void> {
    try {
      const { commands } = await this.backend.globalShortcutTable();
      const { current, problem } = commands.find((each) => each.id === "quick-note") ?? {};
      const keys = current && !problem ? formatAccelerator(current) : null;
      if (keys === this.quickNoteKeys) return;
      this.quickNoteKeys = keys;
      this.showEmptyPanes();
    } catch (error) {
      console.warn(error);
    }
  }

  /** The empty panes, the status bar and the settings and sidebar buttons name the shortcuts there
   * are now, and the editors give the keys the menu has too to the menu. */
  private shortcutsChanged(): void {
    this.settingsButton.setShortcut(
      this.shortcuts && fixedShortcutHint(this.shortcuts, SETTINGS_FIXED_NAME),
    );
    const toggle = this.shortcutHint("toggle-sidebar");
    this.collapseButton.setShortcut(toggle);
    this.expandButton.setShortcut(toggle);
    this.memoList.setNewMemoShortcut(this.shortcutHint("new-memo"));
    this.menuKeys = this.shortcuts
      ? menuKeymap(this.shortcuts, (id) => void this.runMenuCommand(id))
      : [];
    for (const doc of this.docs) this.reconfigureMenuKeys(doc);
    for (const pane of this.panes) pane.shortcutsChanged();
  }

  private async runMenuCommand(id: string): Promise<void> {
    // At once, not by way of the native side: what is typed right after ⌘F is for the find field.
    if (id === "find" || id === "replace") return this.onMenu(id);
    try {
      await this.backend.runMenuCommand(id);
    } catch (error) {
      this.report(error);
    }
  }

  /** The font variables live on the root, where the theme's variables are not: a theme never
   * names them. An empty family removes the variable, so styles.css's default shows. */
  private applyEditorFont(): void {
    const { fontSize, fontFamily } = this.settings.editor;
    const style = document.documentElement.style;
    style.setProperty("--editor-size", `${fontSize}px`);
    // A value CSS cannot read is dropped by setProperty, so the last one is removed first.
    style.removeProperty("--editor-font");
    const stack = editorFontStack(fontFamily);
    if (stack) style.setProperty("--editor-font", stack);
    const font = this.editorFont();
    if (font.family === this.appliedFont?.family && font.size === this.appliedFont.size) return;
    this.appliedFont = font;
    for (const doc of this.docs) this.reconfigureFont(doc);
  }

  /** The editors' font as the settings make it (`fontEffect`). */
  private editorFont(): EditorFont {
    const { fontSize, fontFamily } = this.settings.editor;
    return {
      family: editorFontStack(fontFamily) || "var(--large-text-font)",
      size: `${fontSize}px`,
    };
  }

  /** Settings or extensions changed (this window's settings screen or another's). */
  private async onConfigChanged(): Promise<void> {
    const shortcutsRead = this.loadShortcuts();
    await this.loadSettings();
    // As the editors have them, not as they were when this read began: another change's read may
    // have been applied since.
    const before = this.appliedEditor;
    this.appliedEditor = this.settings.editor;
    this.applyEditorFont();
    this.applyEditorBasics(before);
    if (this.settings.editor.lineNumbers !== before.lineNumbers) {
      for (const doc of this.docs) this.reconfigureLineNumbers(doc);
    }
    if (await shortcutsRead) this.shortcutsChanged();
    await this.loadRegistry();
    // An extension may have been reinstalled, replaced, removed or switched: what was read from
    // its files is stale, so every open tab reads its language again. Theme and root changes
    // leave the set alone and keep the caches.
    const signature = extensionSignature(this.registry);
    if (signature !== this.extensionSet) {
      this.extensionSet = signature;
      this.languageConfigs.clear();
      this.highlight.forgetGrammars();
      for (const doc of this.docs) void doc.refreshLanguage();
    }
    await this.theme.refresh();
    for (const listener of this.configListeners) listener();
  }

  /** The editor basics (editor basics spec): every open tab's state follows a change of the wrap,
   * indent or fold-marker setting, the status bar the character count's. */
  private applyEditorBasics(before: EditorSettings): void {
    const { wrap, indent, foldGutter, charCount } = this.settings.editor;
    this.statusBar.setCharCount(charCount);
    if (wrap === before.wrap && indent === before.indent && foldGutter === before.foldGutter)
      return;
    for (const doc of this.docs)
      this.reconfigure(doc, (state) => [
        wrapEffect(state, wrap),
        indentEffect(indent),
        foldGutterEffect(state, foldGutter),
      ]);
  }

  /** 보기 › 줄 바꿈: the setting, for every window (the menu's tick follows it, `follow_checks`). */
  private async toggleWrap(): Promise<void> {
    await this.backend.patchSettings({ editorWrap: !this.settings.editor.wrap });
  }

  extensions(doc: Doc, options: { wrapFits: boolean; text: string }) {
    // A new state: the worker's copy of the old text is no use to it.
    this.dropHighlight(doc);
    const { wrap, indent, foldGutter, lineNumbers } = this.settings.editor;
    return editorExtensions({
      fileName: doc.fileName,
      languageId: this.languageOf(doc)?.id,
      wrap,
      wrapFits: options.wrapFits,
      indent,
      foldGutter,
      foldFits: foldsAt(options.text.length),
      lineNumbers,
      font: this.editorFont(),
      menuKeys: this.menuKeys,
      languageData: doc.languageData,
      highlight: this.highlightFor(doc, options.text.length),
      readOnly: doc.kind === "trashed",
      images: doc instanceof MemoDoc ? this.imageHost(doc) : undefined,
      onUpdate: (update) => this.onUpdate(doc, update),
    });
  }

  /** What `doc`'s editor takes pasted and dropped images through (src/editor/image-paste.ts). */
  private imageHost(doc: MemoDoc): ImageHost {
    return {
      accepts: () =>
        isMarkdown(doc.fileName, this.languageOf(doc)?.id) &&
        doc.mode === "edit" &&
        !doc.leaving &&
        !doc.problem &&
        doc.state !== null &&
        this.docs.includes(doc) &&
        this.viewOf(doc).state === doc.state,
      memoFile: () => doc.info.file,
      saveImage: (fileName, bytes) => this.backend.saveImage(fileName, bytes),
      importImage: (path) => this.backend.importImage(path),
      apply: (make) => {
        const start = doc.state;
        if (!start || !this.docs.includes(doc)) return;
        const spec = make(start);
        if (!spec) return;
        const view = this.viewOf(doc);
        if (view.state === start) return view.dispatch(spec);
        // Not on show (another tab of the pane, or its preview): the editor takes the state up
        // when it shows the tab again, as a preview's task toggle does.
        const tr = start.update(spec);
        doc.update({
          state: tr.state,
          startState: start,
          docChanged: tr.docChanged,
          selectionSet: true,
        });
      },
      added: (memo) => this.memoList.upsert(memo),
      notice: (message) => this.statusBar.setMessage(message, "error"),
      report: (error) => this.report(error),
    };
  }

  /** The tab's highlighting for its current language: the same extension (and worker document)
   * while the language stays, a new one when it changes. */
  private highlightFor(doc: Doc, length: number): Extension {
    const lang = this.languageOf(doc);
    const key =
      lang?.grammar && length <= HIGHLIGHT_LIMIT_CHARS ? `${lang.extension}:${lang.id}` : null;
    const current = this.highlights.get(doc);
    if (current && current.key === key) return current.highlighting.extension;
    this.dropHighlight(doc);
    if (!lang || !key) return [];
    // Closed by now (its read, or its language's data, answering after it went): nothing drops
    // what is kept for a tab no pane has, and its text and undo history would stay with it for
    // as long as the page lives.
    if (!this.docs.includes(doc)) return [];
    const highlighting = workerHighlighting(this.highlight, lang, () => {
      if (!this.perf.enabled || this.coloured.has(doc.tabId)) return;
      this.coloured.add(doc.tabId);
      this.mark(`open-first-tokens:${doc.tabId}`);
    });
    this.highlights.set(doc, { key, highlighting });
    if (this.isActive(doc)) this.syncHighlightVisibility();
    return highlighting.extension;
  }

  /** Tells the worker which documents are on screen: it works on those first, and the hidden
   * tabs' documents only as far as they were shown. */
  syncHighlightVisibility(): void {
    this.highlight.setVisible(
      this.panes.flatMap((pane) => {
        const active = pane.tabs.active && this.highlights.get(pane.tabs.active);
        return active ? [active.highlighting.doc] : [];
      }),
    );
  }

  private dropHighlight(doc: Doc): void {
    this.highlights.get(doc)?.highlighting.close();
    this.highlights.delete(doc);
  }

  languages(): LanguageInfo[] {
    return this.registry.languages;
  }

  /** The language of a tab: the chosen one, else the file name's (spec 「편집기」). */
  languageOf(doc: Doc): LanguageInfo | undefined {
    return (
      (doc.language && this.registry.language(doc.language)) ||
      this.registry.languageForFile(doc.fileName)
    );
  }

  /** language-configuration.json of `lang`, read once per language. */
  languageConfig(lang: LanguageInfo | undefined): Promise<LanguageData> {
    if (!lang?.configuration) return Promise.resolve({});
    const key = `${lang.extension}/${lang.configuration}`;
    let pending = this.languageConfigs.get(key);
    if (!pending) {
      pending = this.backend
        .readExtensionFile(lang.extension, lang.configuration)
        .then((bytes) => languageData(parseLanguageConfiguration(new TextDecoder().decode(bytes))))
        .catch((error: unknown) => {
          if (!pageLeaving())
            console.warn(`language configuration of ${lang.id} could not be read`, error);
          return {};
        });
      this.languageConfigs.set(key, pending);
    }
    return pending;
  }

  changed(doc: Doc, change: Change): void {
    for (const listener of this.docListeners) listener(doc, change);
    const pane = this.paneOf(doc);
    const active = doc === pane.tabs.active;
    const status = this.statusOf(pane);
    // Not on "language": that is the language data arriving, which leaves the info as it was and
    // may land after a removal has been listed — upserting then brings the gone memo back.
    if (doc instanceof MemoDoc && change === "info") this.memoList.upsert(doc.info);
    // A save that recovered a vanished memo gave the tab a new memo.
    if (active && status && doc instanceof MemoDoc && change === "info")
      this.memoList.setActive(doc.info.id);
    if (doc instanceof MemoDoc && change === "deleted") this.memoList.remove(doc.info.id);
    if (change === "info") this.followPlace(doc);
    if (change === "language") {
      this.reconfigureLanguage(doc);
      // An external file's pick lives in the session only.
      this.saveSessionSoon();
    }
    if (active && change === "notice") status?.setMessage(doc.notice ?? "");
    if (active && change === "banner") pane.surface.banner.render(doc.banner);
    // The kept-conflict banner is in the session until the person closes it.
    if (change === "banner" && doc instanceof MemoDoc) this.saveSessionSoon();
    if (active && change === "reloaded") pane.showReloaded(doc);
    if (active && change === "saved" && doc instanceof ExternalDoc) status?.setMessage("저장됨");
    // A memo that saved after a failed save no longer has the error to show.
    if (active && change === "saved" && doc instanceof MemoDoc && status?.showsError)
      status.setMessage("");
    // A draft kept on a retry: the failure's message is no longer true either.
    if (active && change === "recovered" && status?.showsError) status.setMessage("");
    if (change === "error") this.report(doc.error);
    pane.renderTabs();
  }

  memoInfo(id: string): MemoInfo | undefined {
    return this.memoList.get(id);
  }

  /** A preview's link to a memo (spec 2026-11-14 md-preview 「링크」): `dir` is the folder of the
   * linking file, null for a memo — the workspace's own. */
  async openLinkedMemo(path: string, dir: string | null): Promise<string | null> {
    const found = memoOfLink(path, dir ?? this.workspacePath, this.workspacePath);
    if (found.kind === "outside") return LINK_OUTSIDE;
    const memo = this.memoList.byFile(found.name);
    if (!memo) return linkMissing(found.name);
    await this.openMemo(memo.id);
    return null;
  }

  /** `line` (a search result) is the line a large text viewer opens at: set on the pane the tab
   * lands in, which is the focused one only until the claim and the listing have answered. */
  async openMemo(id: string, line?: number): Promise<void> {
    let doc: Doc | undefined = this.memoTab(id);
    if (!doc) {
      let info: MemoInfo | undefined = this.memoList.get(id);
      if (!info) {
        await this.refreshMemos();
        info = this.memoList.get(id);
      }
      if (!info) return this.report(new Error("메모를 찾을 수 없습니다"));
      if (!(await this.claim({ kind: "memo", id }))) return;
      // Another request may have opened it while the claim was on its way.
      doc = this.memoTab(id) ?? this.insertClaimed(new MemoDoc(this, info));
    }
    // Before the tab is shown: its viewer may be on show before `openMemo` returns.
    if (line !== undefined) this.paneOf(doc).pendingLine = { memoId: id, line };
    await this.showTab(doc);
  }

  async openExternal(path: string): Promise<void> {
    let doc: Doc | undefined = this.externalTab(path);
    if (!doc) {
      if (!(await this.claim({ kind: "external", path }))) return;
      doc = this.externalTab(path) ?? this.insertClaimed(new ExternalDoc(this, path));
    }
    await this.showTab(doc);
  }

  /** A trashed row (memo trash spec 「내용 보기」): the memo read-only, in the tab it has if one is
   * open. Not claimed: the trash reads the same in every window. */
  async openTrashed(id: string): Promise<void> {
    let doc: Doc | undefined = this.trashedTab(id);
    if (!doc) {
      const info = this.trashList.get(id);
      if (!info) return;
      doc = this.focused.tabs.insertAfterActive(this.trashDoc(info));
    }
    await this.showTab(doc);
  }

  async newMemo(): Promise<void> {
    await this.newMemoIn(this.focused, "after-active");
  }

  async newMemoIn(pane: Pane, at: "after-active" | "end"): Promise<void> {
    await this.focusOn(pane);
    // Closed, or the focus went elsewhere while a composition ended.
    if (this.focused !== pane || !this.panes.includes(pane)) return;
    const info = await this.backend.createMemo();
    this.memoList.upsert(info);
    if (!(await this.claim({ kind: "memo", id: info.id }))) return;
    const doc = this.insertClaimed(new MemoDoc(this, info), at);
    doc.startEmpty();
    await this.showTab(doc);
  }

  canDragWindow(pane: Pane): boolean {
    const rect = rectsOf(this.layout).get(pane.id);
    return this.windowStart.macTitlebar && rect !== undefined && rect.y <= EDGE;
  }

  dragWindow(): void {
    void this.backend.startWindowDrag().catch((error: unknown) => this.report(error));
  }

  async closeTab(tabId: string): Promise<void> {
    const doc = this.docs.find((each) => each.tabId === tabId);
    if (!doc) return;
    // The tab on show is saved as it closes: a syllable still being composed lands in it first.
    const pane = this.paneOf(doc);
    if (doc === pane.tabs.active && (await pane.settle()) && !this.docs.includes(doc)) return;
    if (await this.closeDoc(doc)) return;
    // Kept open for an answer the banner is asking for: say so, or ⌘W seems to do nothing.
    if (doc.banner?.kind === "conflict") this.statusBar.setMessage(CHOOSE_VERSION_FIRST);
  }

  /** Closes `doc` as its close mark does; `false` when it stays open (focused again when it is
   * the active tab). */
  private async closeDoc(doc: Doc): Promise<boolean> {
    const pane = this.paneOf(doc);
    pane.capture(doc);
    // The editor lets go of the tab before it is written: the memo is still named, or deleted when
    // empty, after its last save, and a key typed meanwhile would be saved once the tab is gone —
    // over what the memo opened again holds by then. An external file with edits stays in sight
    // while it is asked about.
    const asks = doc instanceof ExternalDoc && doc.modified;
    let stay = asks ? null : this.letGo(doc);
    const ask = async () => {
      const choice = await askUnsaved(doc.title);
      if (choice !== "cancel") stay = this.letGo(doc);
      return choice;
    };
    let closed = false;
    try {
      closed = await doc.close(ask);
    } finally {
      if (!closed) {
        stay?.();
        // Showing the tab again cleared the status bar of why it stays.
        if (stay && doc.error) this.statusBar.setMessage(describeError(doc.error), "error");
      }
    }
    if (!closed) {
      if (doc === pane.tabs.active) pane.view.focus();
      return false;
    }
    await this.takeOut(pane, doc);
    return true;
  }

  /** 「휴지통으로 이동」 (memo trash spec 「휴지통으로 옮기기」), without asking. A tab of this window
   * showing the memo is saved and closed first, so the trash gets its last text; when that fails or
   * a conflict waits for its answer, nothing moves and the status bar says so. A memo another
   * window has open is left to that window, which hears `onTrashRequest` and comes back here. */
  async trashMemo(id: string, sending?: Sending): Promise<TrashOutcome> {
    let target = id;
    const doc = this.memoTab(id);
    const shown = doc && doc === this.paneOf(doc).tabs.active;
    if (doc) {
      await settleComposition(this.viewOf(doc));
      if (!this.docs.includes(doc)) return "other";
      if (!(await this.closeDoc(doc))) {
        this.statusBar.setMessage(NOT_TRASHED);
        return "unsaved";
      }
      // A save that recovered a vanished memo wrote the text under a new ID.
      target = doc.info.id;
    }
    let outcome;
    try {
      outcome = await this.backend.trashMemo(target);
    } catch (error) {
      // Gone already: an empty new memo its close deleted, or a file another app removed.
      if (errorCode(error) !== "unknown-memo") throw error;
      this.memoList.remove(target);
      return "other";
    }
    if (outcome.kind !== "trashed") {
      sending?.awaited.add(target);
      return "other";
    }
    sending?.went.push(outcome.item);
    if (shown) sending?.shown.add(target);
    this.memoList.remove(target);
    await this.refreshTrash();
    return "trashed";
  }

  /** The memo list's 「휴지통으로 이동」 and ⌘⌫, for every row picked: the status bar says what went
   * (list keyboard spec 「문맥 메뉴」), with 「되돌리기」 beside it. */
  private async trashMemos(ids: string[]): Promise<void> {
    const sending: Sending = { went: [], unsaved: 0, awaited: new Set(), shown: new Set() };
    this.sending = sending;
    const { results, error } = await eachInTurn(ids, (id) => this.trashMemo(id, sending));
    sending.unsaved = results.filter((each) => each === "unsaved").length;
    this.saySent(sending);
    // A window that could not save one keeps it: trashed some day, that is not by this sending.
    setTimeout(() => sending.awaited.clear(), AWAITED_MS);
    if (error !== undefined) throw error;
  }

  private saySent(sending: Sending): void {
    const said = trashSummary(sending.went, sending.unsaved);
    if (!said) return;
    this.statusBar.setMessage(said.text, said.tone);
    this.statusBar.offerUndo?.(
      () => void this.takeBack(sending).catch((error: unknown) => this.report(error)),
    );
  }

  /** 「되돌리기」: what `sending` put into the trash and is there by it still, back in the memo list. One
   * alone that was on show is shown again. */
  private async takeBack({ went, shown }: Sending): Promise<void> {
    this.statusBar.setMessage("");
    const there = new Map((await this.backend.listTrash()).map((item) => [item.id, item]));
    const ours = went.filter((item) => there.get(item.id)?.deletedMs === item.deletedMs);
    const had = new Map(ours.map((item) => [item.id, item.file]));
    const { results, error } = await eachInTurn([...had.keys()], (id) =>
      this.backend.restoreMemo(id),
    );
    for (const info of results) this.memoList.upsert(info);
    await this.refreshTrash();
    if (went.length === 1 && results.length === 1 && shown.has(results[0].id))
      await this.openMemo(results[0].id);
    // Pressed with the keys, the button took them away with it.
    else if (document.activeElement === document.body) this.focused.takeKeys();
    const said = untrashSummary(
      results.map((info) => [had.get(info.id)!, info.file]),
      went.length - ours.length,
    );
    if (said) this.statusBar.setMessage(said);
    if (error !== undefined) throw error;
  }

  /** Another window changed the trash: read the way the memo list's changes are, a burst once. */
  private trashChanged(): void {
    if (this.trashChangedSoon !== null) return;
    this.trashChangedSoon = window.setTimeout(() => {
      this.trashChangedSoon = null;
      void this.refreshTrash();
    }, MEMOS_GATHER_MS);
  }

  /** Reads the trash again for its pane and its button's count. */
  private async refreshTrash(): Promise<void> {
    const read = ++this.trashReads;
    try {
      const items = await this.backend.listTrash();
      if (read !== this.trashReads) return;
      this.trashList.setItems(items);
      this.trashButton.setCount(items.length);
      const { sending } = this;
      const come = items.filter((item) => sending?.awaited.delete(item.id));
      if (sending && come.length > 0) {
        sending.went.push(...come);
        this.saySent(sending);
      }
    } catch (error) {
      console.warn(error);
      return;
    }
    await this.followTrash();
  }

  /** The trashed tabs whose memo has left the trash, here or in another window: a restored one
   * becomes the memo's tab, one purged or emptied closes (memo trash spec 「내용 보기」). One
   * trashed again since it was read — restored, written in and trashed within one gather — reads
   * what the trash holds now. */
  private async followTrash(): Promise<void> {
    const again = this.docs.filter(
      (doc): doc is TrashDoc =>
        doc instanceof TrashDoc &&
        (this.trashList.get(doc.info.id)?.deletedMs ?? doc.info.deletedMs) !== doc.info.deletedMs,
    );
    for (const doc of again) {
      const info = this.trashList.get(doc.info.id);
      if (info && this.docs.includes(doc)) await this.swapDoc(doc, this.trashDoc(info));
    }
    const gone = this.docs.filter(
      (doc): doc is TrashDoc => doc instanceof TrashDoc && !this.trashList.get(doc.info.id),
    );
    if (gone.length === 0) return;
    // Another window's restore may not be in this window's memo list yet.
    if (gone.some((doc) => !this.memoList.get(doc.info.id))) await this.refreshMemos();
    for (const doc of gone) {
      if (!this.docs.includes(doc)) continue;
      const info = this.memoList.get(doc.info.id);
      await (info ? this.turnIntoMemo(doc, info) : this.closeDoc(doc));
    }
  }

  /** A restored memo takes its trashed tab's place, read and editable, once its place is this
   * window's. Another window that opened it first keeps it, and the trashed tab closes: one memo
   * is in one place. */
  private async turnIntoMemo(doc: TrashDoc, info: MemoInfo): Promise<void> {
    const ref: TabRef = { kind: "memo", id: info.id };
    const [claimed] = await claimPlaces(this.backend, [ref], false);
    // Turned already (two reads of the trash crossing): the memo's tab holds the place. Closed
    // while the claim was out: no tab holds what it won, so it goes, or another window's click
    // on the memo would be sent here to open it.
    if (!this.docs.includes(doc)) {
      if (claimed && !this.memoTab(info.id))
        void this.backend.releaseTab(ref).catch((error: unknown) => console.warn(error));
      return;
    }
    if (!claimed) {
      await this.closeDoc(doc);
      return;
    }
    this.paneOf(doc).capture(doc);
    const memo = new MemoDoc(this, info);
    memo.scrollAnchor = doc.scrollAnchor;
    memo.restoreSelection = doc.selectionJSON;
    this.held.set(memo, memo.tabRef);
    await this.swapDoc(doc, memo);
    this.saveSessionSoon();
  }

  /** `next` in `doc`'s place among its pane's tabs, shown when `doc` was. */
  private async swapDoc(doc: Doc, next: Doc): Promise<void> {
    const pane = this.paneOf(doc);
    pane.tabs.replace(doc, next);
    this.dropHighlight(doc);
    this.coloured.delete(doc.tabId);
    if (pane.tabs.active === doc) {
      pane.tabs.active = null;
      await pane.activate(next);
    } else pane.renderTabs();
  }

  private trashDoc(info: TrashedInfo): TrashDoc {
    return new TrashDoc(this, info, {
      restore: (memo) => this.restoreTrashed(memo),
      purge: (memo) => this.purgeTrashed(memo),
    });
  }

  /** The trash button: the trash in the memo list's place, or the memo list back. */
  private async toggleTrash(): Promise<void> {
    if (this.sidebar.shown === "trash") return this.showMemoList();
    this.sidebar.show("trash");
    await this.refreshTrash();
  }

  private showMemoList(): void {
    this.sidebar.show("memos");
  }

  /** The context menu of the trashed rows picked: 복구, Finder for one alone, or 영구 삭제 after
   * asking once. */
  private async trashMenu(ids: string[], at?: MenuPoint): Promise<void> {
    const picked = await this.backend.showPopupMenu(trashRowMenu(ids.length), at);
    if (picked === RESTORE) await this.restoreMany(ids);
    if (picked === REVEAL_IN_FINDER)
      await revealFile(this.conveniences, { kind: "trashed", id: ids[0] });
    if (picked === PURGE) await this.purgeMany(ids);
  }

  private async restoreMany(ids: string[]): Promise<void> {
    if (ids.length === 1) return this.restoreTrashed(ids[0]);
    const { results, error } = await eachInTurn(ids, (id) => this.backend.restoreMemo(id));
    for (const info of results) this.memoList.upsert(info);
    await this.refreshTrash();
    if (error !== undefined) throw error;
  }

  /** The trash list's ⌘⌫ and 「영구 삭제」 for the rows picked: one question for all of them. */
  private async purgeMany(ids: string[]): Promise<void> {
    if (ids.length === 1) return this.purgeTrashed(ids[0]);
    if (!(await confirm(purgeManyQuestion(ids.length), "영구 삭제", "danger", NO_WAY_BACK))) return;
    const { error } = await eachInTurn(ids, (id) => this.backend.purgeTrashed(id));
    await this.refreshTrash();
    if (error !== undefined) throw error;
  }

  /** Back into the memo list, under the next free name when its own is taken; not opened. */
  async restoreTrashed(id: string): Promise<void> {
    const info = await this.backend.restoreMemo(id);
    this.memoList.upsert(info);
    await this.refreshTrash();
  }

  /** Removes a trashed memo for good, once the person said so. */
  async purgeTrashed(id: string): Promise<void> {
    const item = this.trashList.get(id);
    if (!item) return;
    const sure = await confirm(
      `‘${item.file}’ 메모를 영구 삭제할까요?`,
      "영구 삭제",
      "danger",
      NO_WAY_BACK,
    );
    if (!sure) return;
    await this.backend.purgeTrashed(id);
    await this.refreshTrash();
  }

  /** 「휴지통 비우기」: everything in the trash goes for good, once the person said so. */
  async emptyTrash(): Promise<void> {
    const count = this.trashList.count;
    if (count === 0) return;
    const sure = await confirm(
      "휴지통을 비울까요?",
      "휴지통 비우기",
      "danger",
      `메모 ${count}개가 영구 삭제되며 되돌릴 수 없습니다.`,
    );
    if (!sure) return;
    await this.backend.emptyTrash();
    await this.refreshTrash();
  }

  /** Takes `doc` out of `pane` for good (closed, or gone to another window): its place is let go
   * of unless it is no longer held, and a pane left empty closes. */
  private async takeOut(pane: Pane, doc: Doc): Promise<void> {
    doc.end();
    const shown = pane.detach(doc);
    this.release(doc);
    this.dropHighlight(doc);
    this.coloured.delete(doc.tabId);
    await shown;
    if (pane.tabs.list.length === 0) this.closePane(pane);
    this.saveSessionSoon();
  }

  /** Shows `doc` in the pane that has it, and focuses that pane. */
  async previewIn(pane: Pane): Promise<void> {
    await this.focusOn(pane);
    if (this.focused === pane) await this.onMenu("toggle-preview");
  }

  async paneMenu(pane: Pane, at: MenuPoint): Promise<void> {
    try {
      await this.askPaneMenu(pane, at);
    } catch (error) {
      this.report(error);
    }
  }

  private async askPaneMenu(pane: Pane, at: MenuPoint): Promise<void> {
    await this.focusOn(pane);
    const doc = pane.tabs.active;
    if (this.focused !== pane || !doc) return;
    const text = doc.state !== null && !doc.problem;
    const items = paneMenu({ kind: doc.kind, ...pane.findable, text }, (id) =>
      this.commandItem(id),
    );
    const picked = await this.backend.showPopupMenu(items, at);
    // Another tab, or another pane, came on show while the menu was up: it was not for that one.
    if (!picked || this.focused !== pane || pane.tabs.active !== doc) return;
    if (picked === REVEAL_IN_FINDER) await revealFile(this.conveniences, fileTarget(doc));
    else if (picked === COPY_PATH) await copyPath(this.conveniences, fileTarget(doc));
    else if (picked === TRASH) {
      if (doc instanceof MemoDoc) await this.trashMemos([doc.info.id]);
    } else await this.onMenu(picked);
  }

  /** The item app command `id` has in the menu bar, for a pop-up menu: the same name and the
   * shortcut it has now. */
  private commandItem(id: string): PopupMenuItem {
    const command = this.shortcuts?.commands.find((each) => each.id === id);
    return {
      id,
      text: command?.label ?? COMMAND_NAMES[id] ?? id,
      ...(command?.current ? { accelerator: command.current } : {}),
    };
  }

  private async showTab(doc: Doc): Promise<void> {
    // Picked in the sidebar over it, or asked for some other way: it is to be seen.
    if (this.isOver) this.showOver(false);
    const pane = this.paneOf(doc);
    await this.focusOn(pane);
    await pane.activate(doc);
  }

  /** Moves `doc` to `index` of `to`'s tabs (as they are before the move; `to` may be its own pane),
   * where it is the active tab of the focused pane. It is the same tab, not saved on the way: its
   * text, edit history and place go with it. A pane it leaves empty closes. */
  async moveTab(doc: Doc, to: Pane, index: number): Promise<void> {
    await settleComposition(this.focused.view);
    // Closed, or its pane closed, while the composition ended.
    if (!this.docs.includes(doc) || !this.panes.includes(to)) return;
    await this.relocate(doc, to, index);
  }

  /** Takes the keys from `doc`, which is about to go: its pane shows nothing from here on. What it
   * returns is for the tab that stays after all: it is shown again where it is by then, if it is
   * the active tab there. A tab on its way already is left to whoever took it. */
  private letGo(doc: Doc): () => void {
    if (doc.leaving) return () => {};
    const from = this.paneOf(doc);
    doc.leaving = true;
    if (doc === from.tabs.active) {
      from.capture(doc);
      from.surface.showNothing();
    }
    return () => {
      doc.leaving = false;
      const pane = this.paneOf(doc);
      if (!this.docs.includes(doc) || doc !== pane.tabs.active) return;
      pane.show(doc);
      if (pane === this.focused) pane.takeKeys();
    };
  }

  /** Moves `doc` into a new window of this workspace (「탭을 새 창으로 이동」), which opens with
   * it alone and reads it afresh: a memo is saved first, an external file's edits kept as its
   * draft. When that fails, or a banner still asks about the file, the tab stays and the status
   * bar says so. Leaving, the tab is not closed — a blank new memo is not deleted: it is the other
   * window's now. Returns whether it moved. Dragged out of the window, `at` is the screen point it
   * was let go at: the tab goes to the window of this workspace there, else a new window there
   * (`Backend.tearOffTab`). */
  async tearOff(doc: Doc, at?: { x: number; y: number }): Promise<boolean> {
    await settleComposition(this.focused.view);
    // Already on its way: the tab stays in its bar while it is written, and can be dragged out or
    // picked from its menu again. A second hand-over would be refused by the backend once the first
    // is through, and its `stay` would show a tab that is gone.
    if (!this.docs.includes(doc) || doc.leaving) return false;
    if (!doc.tabRef) {
      this.statusBar.setMessage(NOT_TORN_OFF);
      return false;
    }
    // The editor lets go of the tab first: a key typed while it is written and handed over would
    // reach a tab that is leaving, and its late save would land after the new window has read it.
    const stay = this.letGo(doc);
    let handed: boolean;
    try {
      handed = await doc.handOver();
    } catch (error) {
      stay();
      this.report(error);
      return false;
    }
    if (!handed) {
      stay();
      // After `show`, which puts the tab's own notice in the status bar.
      const asks = asksAboutFile(doc.banner);
      this.statusBar.setMessage(asks ? NOT_MOVED_WITH_BANNER : NOT_MOVED_TO_NEW_WINDOW, "error");
      return false;
    }
    // Closed while it was written.
    if (!this.docs.includes(doc) || !inSession(doc)) return false;
    const pane = this.paneOf(doc);
    try {
      await this.backend.tearOffTab(JSON.stringify(sessionTab(doc, this.deviceId)), doc.tabRef, at);
    } catch (error) {
      stay();
      this.report(error);
      return false;
    }
    // The backend gave its place to the new window: there is nothing to release.
    this.held.delete(doc);
    if (doc instanceof ExternalDoc) doc.stopWatching();
    await this.takeOut(pane, doc);
    // At once, not on its timer: the window the tab went to has it in its session already.
    await this.saveSessionNow();
    return true;
  }

  async tabMenu(tabId: string): Promise<void> {
    const doc = this.docs.find((each) => each.tabId === tabId);
    if (!doc) return;
    const picked = await this.backend.showPopupMenu([
      ...SPLIT_TAB_ITEMS.map(({ id, text }) => ({ id, text })),
      // A trashed memo's tab stays in this window.
      ...(doc.tabRef ? [{ id: MOVE_TAB_TO_NEW_WINDOW, text: "탭을 새 창으로 이동" }] : []),
      ...tabFileItems(doc.kind),
    ]);
    if (picked === MOVE_TAB_TO_NEW_WINDOW) await this.tearOff(doc);
    if (picked === VERSIONS && doc instanceof MemoDoc) await this.showVersionsOf(doc);
    if (picked === DUPLICATE && doc instanceof MemoDoc)
      await duplicateMemo(this.conveniences, doc.info.id);
    if (picked === REVEAL_IN_FINDER) await revealFile(this.conveniences, fileTarget(doc));
    if (picked === COPY_PATH) await copyPath(this.conveniences, fileTarget(doc));
    const split = SPLIT_TAB_ITEMS.find((item) => item.id === picked);
    if (!split || !this.docs.includes(doc)) return;
    // The split is of the pane the tab is in, which is the focused one from here.
    await this.focusOn(this.paneOf(doc));
    await this.splitPane(split.side, doc);
  }

  /** `moveTab` once any composition has ended. */
  private async relocate(doc: Doc, to: Pane, index: number): Promise<void> {
    const from = this.paneOf(doc);
    const left = this.focused;
    let shown: Promise<void> | undefined;
    if (from !== to) {
      from.capture(doc);
      shown = from.detach(doc);
    }
    to.tabs.place(doc, index);
    if (left !== to) {
      this.setFocused(to);
      if (left !== from) void left.tabs.active?.leave();
    }
    to.renderTabs();
    try {
      await Promise.all([shown, to.activate(doc)]);
    } finally {
      // The tab has moved whether or not it could be shown: the empty pane goes, the session follows.
      if (from.tabs.list.length === 0) this.closePane(from);
      this.saveSessionSoon();
    }
  }

  placeTab(tabId: string, pane: Pane, index: number): void {
    const doc = this.docs.find((each) => each.tabId === tabId);
    if (doc) void this.moveTab(doc, pane, index).catch((error: unknown) => this.report(error));
  }

  dragTab(tabId: string): TabDrag {
    let dimmed: Pane | null = null;
    let previewed: Pane | null = null;
    /** Where a drop would go, as `over` last showed it: the drop goes there. */
    let target: DropTarget = null;
    const dragged = () => this.docs.find((each) => each.tabId === tabId);
    const outside = (x: number, y: number) =>
      x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight;
    // Away from its own bar — over another pane's, or out of the window — the tab is left dimmed
    // there.
    const dim = (pane: Pane | null) => {
      dimmed?.tabBar.markOut(null);
      dimmed = pane;
      dimmed?.tabBar.markOut(tabId);
    };
    // A place in a tab bar is shown there, the tabs moved for it, and the drop goes to the place
    // shown; a zone of a pane's body by the mask; never both.
    const show = (x: number, home: Pane | null, place: DropOver) => {
      const bar = place && "bar" in place ? place.pane : null;
      if (previewed !== bar) previewed?.tabBar.preview(null);
      previewed = bar;
      const width = home?.tabBar.widthOf(tabId) ?? 0;
      target =
        place && "bar" in place
          ? { pane: place.pane, index: place.pane.tabBar.preview({ id: tabId, width, x }) }
          : place;
      this.showDropMask(target && "zone" in target ? target : null);
    };
    const over = (x: number, y: number) => {
      const doc = dragged();
      const home = doc ? this.paneOf(doc) : null;
      const away = outside(x, y);
      show(x, home, away ? null : this.dropTarget(x, y, doc));
      dim(away || (previewed && previewed !== home) ? home : null);
    };
    const end = () => {
      show(0, null, null);
      dim(null);
    };
    return {
      over,
      drop: (x, y, screenX, screenY) => {
        over(x, y);
        const doc = dragged();
        const to = target;
        end();
        if (doc && outside(x, y)) {
          void this.tearOff(doc, { x: screenX, y: screenY }).catch((error: unknown) =>
            this.report(error),
          );
          return;
        }
        if (!doc || !to) return;
        const moved =
          "index" in to
            ? this.moveTab(doc, to.pane, to.index)
            : to.zone === "center"
              ? this.moveTab(doc, to.pane, to.pane.tabs.list.length)
              : this.splitWithTab(doc, to.pane, to.zone);
        void moved.catch((error: unknown) => this.report(error));
      },
      cancel: end,
    };
  }

  /** What `doc`, dropped at (`x`, `y`), would go to: a pane's tab bar, or a zone of a pane's body
   * (`dropZone`) — a side the pane is too small to split toward is its center. Nothing for a side
   * of `doc`'s own pane when it is that pane's only tab: there is nothing to split. */
  private dropTarget(x: number, y: number, doc: Doc | undefined): DropOver {
    const hit = document.elementsFromPoint(x, y);
    const pane = this.panes.find((each) => hit.includes(each.el));
    if (!pane) return null;
    // The lead in front of the tab bar is left of its first tab: a drop there goes first.
    if (hit.includes(pane.head)) return { pane, bar: true };
    const zone = dropZone(pane.surface.el.getBoundingClientRect(), x, y);
    if (zone === "center") return { pane, zone };
    if (pane.tabs.list.length === 1 && pane.tabs.list[0] === doc) return null;
    return { pane, zone: canSplitRect(this.rectPx(pane), zone) ? zone : "center" };
  }

  /** Shows over `target`'s pane where a drop would put the tab — the pane, or the half a split
   * would give the new pane, as the layout would have it — or, for null, takes the mask away. */
  private showDropMask(target: { pane: Pane; zone: Zone } | null): void {
    const rect = !target
      ? undefined
      : target.zone === "center"
        ? rectsOf(this.layout).get(target.pane.id)
        : rectsOf(splitAt(this.layout, target.pane.id, target.zone, MASK_ID)).get(MASK_ID);
    if (!rect) {
      this.dropMask.remove();
      return;
    }
    // Placed before it is shown: a mask appearing does not slide in from where it last was.
    place(this.dropMask, rect);
    if (!this.dropMask.isConnected) this.panesEl.append(this.dropMask);
  }

  /** Splits `to` and puts `doc` in the new pane on `side` — a tab dropped on that edge of `to` —
   * once any composition has ended, as `moveTab` does. It splits as the mask showed when the tab
   * was let go; the pane is not measured again. A pane it leaves empty closes. */
  private async splitWithTab(doc: Doc, to: Pane, side: Side): Promise<void> {
    await settleComposition(this.focused.view);
    // Closed, or its pane closed, while the composition ended.
    if (!this.docs.includes(doc) || !this.panes.includes(to)) return;
    if (to.tabs.list.length === 1 && to.tabs.list[0] === doc) return;
    const pane = this.makePane();
    this.panesEl.append(pane.el);
    this.arrange(splitAt(this.layout, to.id, side, pane.id), [pane]);
    await this.relocate(doc, pane, 0);
  }

  private makePane(): Pane {
    const pane = new Pane(`pane-${++this.paneCount}`, this);
    // A click anywhere in a pane — its tab bar, its editor — focuses it.
    pane.el.addEventListener("mousedown", () => void this.focusOn(pane), { capture: true });
    return pane;
  }

  /** `layout` is the window's from now on: `panes` follows its leaves — the panes there are and
   * `added` — and they are laid out by it. A pane no leaf names is no longer the window's. */
  private arrange(layout: LayoutNode, added: readonly Pane[] = []): void {
    const byId = new Map([...this.panes, ...added].map((pane) => [pane.id, pane]));
    this.layout = layout;
    this.panes.splice(0, this.panes.length, ...leafIds(layout).flatMap((id) => byId.get(id) ?? []));
    this.syncPanes();
  }

  /** Where the panes lie, which is focused, and what an empty pane says, as they are now. */
  private syncPanes(): void {
    this.panesEl.classList.toggle("split", this.panes.length > 1);
    this.layoutPanes();
    for (const pane of this.panes) {
      pane.el.classList.toggle("focused", pane === this.focused);
      if (pane.tabs.list.length === 0) pane.showEmptyText();
    }
  }

  /** Puts every pane and boundary grip where `layout` has it, and the lead in the top left pane.
   * In percentages of the editing area, so a window resized needs no new layout, and a pane under
   * its minimum still shows. Panes keep their place in the DOM: one moved would lose its focus,
   * and its viewer frame would load again. */
  layoutPanes(): void {
    const rects = rectsOf(this.layout);
    for (const pane of this.panes) {
      const rect = rects.get(pane.id);
      if (!rect) continue;
      place(pane.el, rect);
      // The line between two panes is the border of the one right of it or below it.
      pane.el.classList.toggle("after-left", rect.x > EDGE);
      pane.el.classList.toggle("after-top", rect.y > EDGE);
      if (rect.x <= EDGE && rect.y <= EDGE) pane.attachLead(this.lead);
    }
    this.boundaries = dividersOf(this.layout);
    while (this.grips.length < this.boundaries.length) {
      const grip = this.grip();
      this.grips.push(grip);
      this.panesEl.append(grip);
    }
    for (const grip of this.grips.splice(this.boundaries.length)) grip.remove();
    this.boundaries.forEach((boundary, index) => {
      const grip = this.grips[index];
      const across = boundary.axis === "column";
      grip.classList.toggle("column", across);
      place(grip, boundary.rect, across ? "height" : "width");
    });
  }

  /** The pane's place in the editing area, in pixels. */
  private rectPx(pane: Pane): Rect {
    const rect = rectsOf(this.layout).get(pane.id) ?? { x: 0, y: 0, width: 1, height: 1 };
    const { width, height } = this.panesEl.getBoundingClientRect();
    return {
      x: rect.x * width,
      y: rect.y * height,
      width: rect.width * width,
      height: rect.height * height,
    };
  }

  /** A grip over a boundary between panes (`boundaries`, by its own place in `grips`); dragged, the
   * boundary moves. */
  private grip(): HTMLElement {
    const el = h("div", { class: "pane-divider" });
    el.addEventListener("pointerdown", (down) => {
      const boundary = this.boundaries[this.grips.indexOf(el)];
      if (!boundary || down.button !== 0) return;
      down.preventDefault();
      const start = this.layout;
      const { width, height } = this.panesEl.getBoundingClientRect();
      let current = start;
      const stop = followPress(
        el,
        down,
        (event) => {
          // A pane opened or closed under the drag: the boundary is no longer the one taken.
          if (this.layout !== current) return stop();
          const delta =
            boundary.axis === "row" ? event.clientX - down.clientX : event.clientY - down.clientY;
          current = resizeAt(start, boundary.path, boundary.index, delta, { width, height });
          this.layout = current;
          this.layoutPanes();
        },
        () => this.saveSessionSoon(),
      );
    });
    return el;
  }

  /** ⌘\ and ⇧⌘\: the focused pane gives its half on `side` to a new pane, which takes `doc` — by
   * default the focused pane's active tab — and the focus. The new pane opens empty for `null`, or
   * when `doc` is the focused pane's only tab. */
  async splitPane(side: Side = "right", doc?: Doc | null): Promise<void> {
    const from = this.focused;
    await settleComposition(from.view);
    if (this.focused !== from) return;
    if (!canSplitRect(this.rectPx(from), side)) {
      this.statusBar.setMessage(TOO_NARROW_TO_SPLIT);
      return;
    }
    const chosen = doc === undefined ? from.tabs.active : doc;
    const alone = from.tabs.list.length === 1 && from.tabs.list[0] === chosen;
    const moving = chosen && !alone && this.docs.includes(chosen) ? chosen : null;
    const pane = this.makePane();
    this.panesEl.append(pane.el);
    this.arrange(splitAt(this.layout, from.id, side, pane.id), [pane]);
    this.setFocused(pane);
    if (moving) await this.relocate(moving, pane, 0);
    else void from.tabs.active?.leave();
  }

  /** ⌥⌘ and an arrow: the pane on `side` of the focused one; nothing when there is none. */
  focusPane(side: Side): void {
    const id = neighbor(rectsOf(this.layout), this.focused.id, side);
    const next = this.panes.find((pane) => pane.id === id);
    if (next) void this.focusOn(next).catch((error: unknown) => this.report(error));
  }

  /** Closes `pane`, which has no tabs; the window's only pane stays. Its room goes as `removeLeaf`
   * gives it — to the pane before it in its branch, the one after when it is first — and the focus,
   * when it had it, to the first pane of what took the room. Keys on the lead stay on it as it goes
   * to the new top left pane. */
  closePane(pane: Pane): void {
    if (!this.panes.includes(pane) || this.panes.length < 2 || pane.tabs.list.length) return;
    const heir = this.panes.find((each) => each.id === heirOf(this.layout, pane.id));
    // Read before the lead leaves the page with the pane, which drops its focus.
    const keysOnLead = this.lead.contains(document.activeElement);
    pane.el.remove();
    pane.closePanel();
    pane.view.destroy();
    pane.destroyHead();
    this.arrange(removeLeaf(this.layout, pane.id));
    if (this.focused === pane) this.setFocused(heir ?? this.panes[0]);
    if (keysOnLead) this.expandButton.focus();
    this.saveSessionSoon();
  }

  /** Moves the focus to `pane`. A composition in the pane left lands there first (core spec
   * 「편집기」), then its tab is left as a tab losing focus is: its title is made, it saves. */
  private async focusOn(pane: Pane): Promise<void> {
    const left = this.focused;
    if (pane === left) return;
    await settleComposition(left.view);
    // Closed meanwhile, or the focus went elsewhere while the composition ended.
    if (!this.panes.includes(pane) || this.focused !== left) return;
    this.setFocused(pane);
    void left.tabs.active?.leave();
  }

  /** The keys, the menu, the memo list and the status bar go to `pane` from now. */
  private setFocused(pane: Pane): void {
    this.focused = pane;
    for (const each of this.panes) each.el.classList.toggle("focused", each === pane);
    pane.showStatus();
    pane.takeKeys();
    this.saveSessionSoon();
  }

  /** Claims `tab` for this window before a tab is made for it. False when another window holds
   * it: the backend has brought that window forward to show it, and nothing opens here. */
  private async claim(tab: TabRef): Promise<boolean> {
    const [claimed] = await claimPlaces(this.backend, [tab], true);
    return claimed;
  }

  private insertClaimed<D extends PlacedDoc>(
    doc: D,
    at: "after-active" | "end" = "after-active",
  ): D {
    this.held.set(doc, doc.tabRef);
    if (at === "end") return this.focused.tabs.place(doc, this.focused.tabs.list.length);
    return this.focused.tabs.insertAfterActive(doc);
  }

  /** `doc` took a tab over under a name of its own (an import): the place goes with the name. */
  private hold(doc: PlacedDoc): void {
    this.held.set(doc, doc.tabRef);
    void this.backend.claimTabs([doc.tabRef], false).catch((error: unknown) => console.warn(error));
  }

  private release(doc: Doc): void {
    const held = this.held.get(doc);
    if (!held) return;
    this.held.delete(doc);
    void this.backend.releaseTab(held).catch((error: unknown) => console.warn(error));
  }

  /** A save that recovered a vanished memo gave the tab a new memo ID: its place follows. */
  private followPlace(doc: Doc): void {
    const held = this.held.get(doc);
    if (!held || !(doc instanceof MemoDoc) || sameTab(held, doc.tabRef)) return;
    this.release(doc);
    this.hold(doc);
  }

  /** Another window asked for a tab this window holds. One it holds without a tab — handed over
   * before this page heard of it (`onAdopt`) — opens here: no window would show it otherwise. A
   * restore under way makes the tabs of the session, which may hold it. */
  private async reveal(tab: TabRef): Promise<void> {
    const doc = tab.kind === "memo" ? this.memoTab(tab.id) : this.externalTab(tab.path);
    if (doc) await this.showTab(doc);
    else if (this.restoring) return;
    else if (tab.kind === "memo") await this.openMemo(tab.id);
    else await this.openExternal(tab.path);
  }

  /** Another window of this workspace let `tab` go over this one at (`x`, `y`), its place already
   * this window's (`onAdopt`): it opens as the last tab of the pane there, else of the focused
   * pane, and is shown. The session is written at once, not on its timer: the other window has
   * written its own without the tab, and an app quitting between the two would lose its place. */
  async adoptTab(tab: SessionTab, x: number, y: number): Promise<void> {
    const open = () =>
      tab.kind === "memo" ? this.memoTab(tab.memoId) : this.externalTab(tab.path);
    let doc: PlacedDoc | null | undefined = open();
    // Made in the other window a moment ago, the memo may not be listed here yet. A reveal of the
    // tab may open it meanwhile: then that tab is the one.
    if (!doc && tab.kind === "memo" && !this.memoList.get(tab.memoId)) {
      await this.refreshMemos();
      doc = open();
    }
    if (!doc) {
      doc = this.session.tabFor(tab);
      if (!doc) {
        // Its place is this window's already: no other window could take the tab again.
        void this.backend.releaseTab(refOf(tab)).catch((error: unknown) => console.warn(error));
        return this.report(new Error("메모를 찾을 수 없습니다"));
      }
      const hit = document.elementsFromPoint(x, y);
      const pane = this.panes.find((each) => hit.includes(each.el)) ?? this.focused;
      this.held.set(doc, doc.tabRef);
      pane.tabs.place(doc, pane.tabs.list.length);
    }
    await this.showTab(doc);
    await this.saveSessionNow();
  }

  /** Everything written now — tab edits, titles and the session. `closing` (the window closes or
   * the app quits) also settles what waits for a choice, a conflicted memo; a window that only
   * hides leaves that open. */
  async flushAll(closing = true): Promise<void> {
    await Promise.all(
      this.docs.map((doc) =>
        (closing ? doc.flush() : doc.leave()).catch((error: unknown) => this.report(error)),
      ),
    );
    if (this.restoring && this.pendingAdopts.length > 0)
      await this.writeHandedTabs().catch((error: unknown) => this.report(error));
    await this.saveSessionNow();
  }

  /** A window still restoring writes no session, and the tabs handed to it meanwhile wait for the
   * restore (`pendingAdopts`) while their places are this window's already. Should it close or the
   * app quit first, they would be in no window's layout: they go behind the first pane's tabs in the
   * layout the native side has for the window, which a window with none yet gets with one pane.
   * Not `SessionSync.build`: with the panes not restored it would write them empty over the saved
   * ones. A tab the layout has already is left where it is, so a second flush adds nothing. */
  private async writeHandedTabs(): Promise<void> {
    const saved = parseWindowSession(parseJson(await this.backend.readWindowLayout()));
    // Done meanwhile: the restore made the session's tabs and writes them with these.
    if (!this.restoring) return;
    const panes = sessionPanes(saved.layout);
    const has = (tab: SessionTab) =>
      panes.some((pane) => pane.tabs.some((each) => sameTab(refOf(each), refOf(tab))));
    const handed = this.pendingAdopts.map(({ tab }) => tab).filter((tab) => !has(tab));
    if (handed.length === 0) return;
    const [first] = panes;
    first.tabs.push(...handed);
    // Adopting shows the tab: the last one handed over is the one in front.
    first.activeTab = first.tabs.length - 1;
    await this.backend.writeWindowLayout(JSON.stringify(saved));
  }

  /** Answers with what is still only in memory: the native side asks before closing over it. A
   * window that closes or switches lets go of its tabs before it answers (`leave`). */
  private async onFlush(id: number, goal: FlushGoal): Promise<void> {
    try {
      // A syllable still being composed goes into its own tab before the tabs are written
      // (closing, quitting, switching the workspace).
      await this.settleCompositions();
      await this.writeForRound(id);
      // A tab still being adopted writes the session once it is placed: a window closing over it
      // would take it along. After the tabs are written, which do not wait on it: the round runs
      // out of time, and a window it closes then goes with what it has written.
      await Promise.allSettled(this.adopting);
      // The window stays open until the native side acts on the answer, and a key typed after the
      // tabs are written would be lost with it. The editors take keys while the tabs are written:
      // what came in meanwhile is written too before the answer.
      if (goal !== "quit") this.leave();
      if (this.docs.some((doc) => doc.unwritten)) await this.writeForRound(id);
    } finally {
      const failed = this.docs.filter((doc) => doc.saveFailed).length;
      const leaving = await this.backend.flushDone(id, failed ? unsavedMemos(failed) : undefined);
      // The round was settled at its timeout, before this answer, and the window stays: no
      // `tote://stay` comes after it.
      if (!leaving && goal !== "quit") this.stay();
    }
  }

  /** Writes the tabs for flush round `id`, telling the native side first what is only in memory
   * until they are written. A write to a volume that stopped answering never ends, and no answer
   * comes: the round runs out of time, and it must ask before it goes over this text rather than
   * take the silence for nothing to write. Taken back once the tabs are written. */
  private async writeForRound(id: number): Promise<void> {
    const unwritten = this.docs.filter(heldInMemory).length;
    // Not waited for: the writes start at once.
    const told = unwritten
      ? this.backend
          .flushWriting(id, unsavedMemos(unwritten))
          .catch((error: unknown) => this.report(error))
      : null;
    await this.flushAll(true);
    if (!told) return;
    await told;
    await this.backend.flushWriting(id).catch((error: unknown) => this.report(error));
  }

  /** The window wrote its tabs to close or to switch its workspace (`onFlush`): every pane lets go
   * of its tab until the window goes, or stays (`stay`). A tab opened meanwhile is not shown
   * either (`Pane.show`). */
  leave(): void {
    // A second round while leaving (⌘W after a switch answered) finds the keys nowhere by now.
    if (!this.leaving) {
      const active = document.activeElement;
      this.keysBeforeLeaving =
        active instanceof HTMLElement && active !== document.body && !this.panesEl.contains(active)
          ? active
          : null;
    }
    this.leaving = true;
    for (const pane of this.panes) {
      const active = pane.tabs.active;
      if (active) pane.capture(active);
      pane.surface.showNothing();
    }
  }

  /** The close or switch is off (`tote://stay`): each pane shows its tab again, and the keys go
   * back where they were before the window left — the focused pane, unless they were outside the
   * panes. */
  stay(): void {
    if (!this.leaving) return;
    this.leaving = false;
    for (const pane of this.panes) {
      const active = pane.tabs.active;
      if (active) pane.show(active);
      else pane.showEmptyText();
    }
    // Only if still there and shown: WebKit keeps the keys in an element hidden since the last
    // layout (the search panel closed meanwhile), and drops them at the next one. The rects lay the
    // page out first.
    const before = this.keysBeforeLeaving?.getClientRects().length ? this.keysBeforeLeaving : null;
    this.keysBeforeLeaving = null;
    before?.focus({ preventScroll: true });
    if (!before || document.activeElement !== before) this.focused.takeKeys();
  }

  /** A syllable still being composed goes into its own tab before the window writes its tabs or
   * another window comes forward. */
  private async settleCompositions(): Promise<void> {
    await Promise.all(this.panes.map((pane) => settleComposition(pane.view)));
  }

  private onUpdate(doc: Doc, update: ViewUpdate): void {
    // From a state the tab has replaced since: a reread puts the new text in, then reads the scroll
    // position, which runs the view's pending measure on the old state. It must not bring it back.
    if (update.startState !== doc.state) {
      // A measure carries nothing to keep. An edit does: nothing should put a shown tab's text in
      // from outside the editor and leave the editor on the old one, so say so if something does.
      if (update.docChanged) console.warn("an edit from a state the tab has replaced was dropped");
      return;
    }
    doc.update(update);
    const pane = this.paneOf(doc);
    if (doc !== pane.tabs.active || !(update.docChanged || update.selectionSet)) return;
    this.statusOf(pane)?.setPosition(update.state, { edited: update.docChanged });
    this.saveSessionSoon();
  }

  /** Another app changed the workspace or a watched file (spec 「외부 변경」): each tab it names
   * reacts, then the memo list is listed again (names, order, added and removed memos). */
  private async onOutside(change: OutsideChange): Promise<void> {
    try {
      if (change.kind === "external") {
        await this.externalTab(change.path)?.onOutside(change.state);
        return;
      }
      for (const each of change.changes) await this.memoTab(each.id)?.onOutside(each);
    } catch (error) {
      this.report(error);
    }
    if (change.kind === "workspace") await this.refreshMemos();
  }

  mark(name: string): void {
    if (this.perf.enabled) this.backend.perfMark(name);
  }

  markNextFrame(name: string): void {
    if (this.perf.enabled) requestAnimationFrame(() => this.backend.perfMark(name));
  }

  private async openExternals(paths: string[]): Promise<void> {
    for (const path of paths) await this.openExternal(path);
  }

  private async cycleTab(step: number): Promise<void> {
    const next = this.focused.tabs.cycle(step);
    if (next) await this.focused.activate(next);
  }

  saveSessionSoon(): void {
    if (!this.restoring)
      this.writes.schedule("session", SESSION_DELAY_MS, () => this.writeSession());
  }

  private async saveSessionNow(): Promise<void> {
    if (this.restoring) return;
    this.writes.schedule("session", 0, () => this.writeSession());
    await this.writes.flush("session");
  }

  private async writeSession(): Promise<void> {
    const session = await this.session.build(() => {
      for (const pane of this.panes) if (pane.tabs.active) pane.capture(pane.tabs.active);
    });
    await this.backend.writeWindowLayout(JSON.stringify(session));
  }

  private async drainPending(): Promise<void> {
    if (this.restoring) return;
    const notices: string[] = [];
    for (const open of await this.backend.takePendingOpens()) {
      if (open.kind === "memo") {
        await this.refreshMemos();
        await this.openMemo(open.id);
      } else if (open.kind === "external") {
        await this.openExternal(open.path);
      } else if (open.kind === "update") {
        // Not awaited: the dialog stays up while the rest of the opens go on.
        void this.screens.openUpdateDialog(this.backend, open);
      } else if (open.kind === "updateFound") {
        this.updateButton.show(open.version);
      } else if (open.kind === "updateGone") {
        this.updateButton.hide();
      } else if (open.kind === "newMemo") {
        // 빠른 메모: ⌘N's way, a dialog up included (global quick note spec 「빠른 메모」). Dropped in a
        // window that wrote its tabs to go: the file would be made, and nothing deletes it.
        if (!this.leaving) await this.onMenu("new-memo");
      } else {
        notices.push(open.message);
      }
    }
    // After the opens: showing a tab sets the status bar, which would wipe a failure of the same
    // request (`tote -i 없는.txt 있는.txt`) before anyone saw it.
    if (notices.length) this.statusBar.setMessage(notices.join(" · "), "error");
  }

  /** The update button: asks as the update stands now, not as it stood when the button went up —
   * another window may have begun downloading it, or installed it, since. */
  private async openCurrentUpdate(): Promise<void> {
    const offer = await this.backend.currentUpdate();
    if (offer) await this.screens.openUpdateDialog(this.backend, offer);
    else this.updateButton.hide();
  }

  private async onMenu(id: string): Promise<void> {
    // The native menu works under a dialog, which has the window until it is answered: a command
    // on the tabs, the panes or the sidebar behind it, or one that asks something more, is
    // dropped. 실행 취소·다시 실행 stay, as WebKit's own — what was typed into the dialog, never the
    // memo behind it (`historyStaysWithTheKeys`); so does 「백업 폴더 열기」, which leaves the
    // window alone.
    if (modalOpen() && id !== "reveal-backups") {
      if (id === "undo" || id === "redo") document.execCommand(id);
      return;
    }
    // On the tabs and the panes: they come out from under the sidebar first.
    if (this.isOver && !OVER_SIDEBAR.has(id)) this.showOver(false);
    try {
      switch (id) {
        case "new-memo":
          return await this.newMemo();
        case "open-file":
          return await this.openExternals(await this.backend.pickFiles());
        case "save":
          return await this.saveActive();
        case "import":
          return await this.importActive();
        case "rename":
          return await this.renameActive();
        case "close-tab":
          if (this.focused.tabs.active) return await this.closeTab(this.focused.tabs.active.tabId);
          // An empty pane closes; the only one stays, and the window closes instead.
          if (this.panes.length > 1) return this.closePane(this.focused);
          return await this.backend.closeWindow();
        case "split-pane":
          return await this.splitPane("right");
        case "split-pane-down":
          return await this.splitPane("bottom");
        case "focus-pane-left":
          return this.focusPane("left");
        case "focus-pane-right":
          return this.focusPane("right");
        case "focus-pane-up":
          return this.focusPane("top");
        case "focus-pane-down":
          return this.focusPane("bottom");
        case MOVE_TAB_TO_NEW_WINDOW:
          if (this.focused.tabs.active) await this.tearOff(this.focused.tabs.active);
          return;
        case "next-tab":
          return await this.cycleTab(1);
        case "prev-tab":
          return await this.cycleTab(-1);
        case "toggle-preview":
          return await this.togglePreview();
        case "toggle-wrap":
          return await this.toggleWrap();
        case "find":
          if (!this.focused.find(false)) this.statusBar.setMessage(NO_FIND);
          return;
        case "replace":
          if (!this.focused.find(true)) this.statusBar.setMessage(NO_REPLACE);
          return;
        case "quick-open":
          return await this.quickOpen();
        case "open-workspace":
          return this.openSwitcher();
        case "new-workspace":
          return await this.newWorkspace();
        case "settings":
          return await this.showSettings();
        case "versions":
          return await this.showVersions();
        case "reveal-backups":
          return await this.backend.revealBackups();
        case "toggle-sidebar":
          return this.toggleSidebar();
        case "search-workspace":
          // A search needs the sidebar: it stays expanded once the search is closed.
          if (this.sidebarCollapsed) this.setSidebarCollapsed(false);
          this.sidebar.show("search");
          return this.searchPanel.focus();
        case "undo":
        case "redo": {
          const pane = this.focused;
          return runHistoryMenu(id, {
            el: pane.el,
            editor: pane.surface.showsEditor ? pane.view : null,
          });
        }
      }
    } catch (error) {
      this.report(error);
    }
  }

  /** The search panel's Escape: back to the memo list and the tab. */
  private closeSearch(): void {
    this.sidebar.show("memos");
    if (this.isOver) return this.showOver(false);
    if (this.focused.tabs.active) this.focused.view.focus();
  }

  /** A search result (spec 「워크스페이스 검색」): the memo's tab, its cursor on the match. */
  private async openMatch(id: string, line: number, column: number): Promise<void> {
    await this.openMemo(id, line);
    const doc = this.memoTab(id);
    if (!doc) return;
    await doc.ensureLoaded();
    const pane = this.paneOf(doc);
    if (doc !== pane.tabs.active) return;
    // A viewer already on show takes the line now; one on its way, in `openLargeText`.
    if (pane.largeText?.doc === doc) pane.takePendingLine(doc);
    if (doc.problem === "too-large" || doc.problem === "long-line") return;
    pane.pendingLine = null;
    if (!doc.state || doc.problem) return;
    const spec = { selection: { anchor: doc.positionOf(line, column) }, scrollIntoView: true };
    if (pane.view.state === doc.state) {
      pane.view.dispatch(spec);
      pane.view.focus();
      return;
    }
    // A Markdown preview on show: the editor takes up from there on 미리보기 전환.
    const start = doc.state;
    const { state } = start.update(spec);
    doc.update({ state, startState: start, docChanged: false, selectionSet: true });
    doc.scrollAnchor = state.doc.lineAt(state.selection.main.head).from;
  }

  /** 미리보기 전환, ⇧⌘P by default (spec 「마크다운 미리보기」): per tab, with the text as it is right now. */
  async togglePreview(): Promise<void> {
    const pane = this.focused;
    const doc = pane.tabs.active;
    if (!doc || !this.registry.viewerFor(doc.fileName, "preview")) return;
    // A tab just picked may still be reading its file: its `show` comes first, then this switch.
    await doc.ensureLoaded();
    if (pane.tabs.active !== doc || !doc.state || doc.problem) return;
    // `capture` reads the scroll only while the editor shows, so a preview keeps the anchor.
    pane.capture(doc);
    await doc.leave();
    if (pane.tabs.active !== doc) return;
    doc.mode = doc.mode === "preview" ? "edit" : "preview";
    pane.show(doc);
    this.saveSessionSoon();
  }

  private async saveActive(): Promise<void> {
    const doc = this.focused.tabs.active;
    if (doc instanceof ExternalDoc) await doc.save();
    else if (doc instanceof MemoDoc) await doc.saveNow();
  }

  private async importActive(): Promise<void> {
    await settleComposition(this.focused.view);
    const doc = this.focused.tabs.active;
    // On its way already (the menu picked twice): another import would make a second memo.
    if (!(doc instanceof ExternalDoc) || doc.leaving) return;
    // The editor lets go of the tab while its text is copied, as it does of one torn off: the memo
    // counts the text it takes over as saved, so a key typed meanwhile would never be written.
    const from = this.paneOf(doc);
    doc.leaving = true;
    from.capture(doc);
    from.surface.showNothing();
    let memo: MemoDoc;
    try {
      memo = await importExternal(doc, this, (memo) => {
        // Closed while it was copied: the memo is in the list, and no tab is left for it.
        if (!this.docs.includes(doc)) return;
        this.paneOf(doc).tabs.replace(doc, memo);
        this.release(doc);
        this.hold(memo);
        this.dropHighlight(doc);
        this.coloured.delete(doc.tabId);
      });
    } catch (error) {
      // The tab stays: it is shown again where it is now, if it is the active tab there.
      doc.leaving = false;
      const pane = this.paneOf(doc);
      if (this.docs.includes(doc) && doc === pane.tabs.active) {
        pane.show(doc);
        if (pane === this.focused) pane.takeKeys();
      }
      throw error;
    }
    this.memoList.upsert(memo.info);
    if (!this.docs.includes(memo)) return;
    const pane = this.paneOf(memo);
    if (pane.tabs.active === doc) {
      pane.tabs.active = null;
      await pane.activate(memo);
    } else pane.renderTabs();
    if (memo.error) this.report(memo.error);
    else this.statusBar.setMessage("워크스페이스로 가져왔습니다");
  }

  private async renameActive(): Promise<void> {
    const pane = this.focused;
    const doc = pane.tabs.active;
    if (!(doc instanceof MemoDoc)) return;
    const name = await promptText("이름 바꾸기", doc.info.file, "이름 바꾸기");
    pane.view.focus();
    const file = name?.trim();
    if (!file || file === doc.info.file) return;
    await doc.rename(file);
  }

  /** The memo list's sort button: one of six orders, for every window (`sidebar.sort`). */
  private async sortMenu(): Promise<void> {
    const current = this.memoList.order;
    const picked = await this.backend.showPopupMenu(
      SORT_ITEMS.map(({ id, text }) => ({ id, text, checked: id === current })),
    );
    if (!isMemoSort(picked) || picked === current) return;
    this.memoList.setSort(picked);
    await this.backend.patchSettings({ sidebarSort: picked });
  }

  /** A tab came on show in a pane. A memo's viewed time is now — but not for the tabs a restore
   * brings back, or the order would change at every launch. */
  viewed(doc: Doc): void {
    if (this.restoring || !(doc instanceof MemoDoc)) return;
    void this.backend.memoViewed(doc.info.id).then(
      (info) => {
        if (this.memoList.get(info.id)) this.memoList.upsert(info);
      },
      (error: unknown) => console.warn(error),
    );
  }

  /** A memo row's context menu (spec 2026-10-30 「이름 바꾸기」·「고정」, conveniences spec
   * 「메뉴」). The workspaces to move to are read as it opens, so one another window made or hid
   * is as the switcher has it. */
  private async memoMenu(ids: string[], at?: MenuPoint): Promise<void> {
    const infos = ids.flatMap((id) => this.memoList.get(id) ?? []);
    if (infos.length === 0) return;
    const targets = await this.backend.listWorkspaces().then(
      (list) => moveTargets(list, this.workspacePath),
      (error: unknown) => {
        console.warn(error);
        return [];
      },
    );
    const picked = await this.backend.showPopupMenu(memoRowMenu(infos, targets), at);
    const { id } = infos[0];
    if (picked === TRASH) await this.trashMemos(infos.map((info) => info.id));
    if (picked === PIN) await this.pinMemos(infos);
    if (infos.length > 1) return this.actOnMany(infos, picked, targets);
    if (picked === RENAME) await this.renameMemo(id);
    if (picked === VERSIONS) {
      await this.openMemo(id);
      // None when another window has the memo: it came to the front with it instead.
      const doc = this.memoTab(id);
      if (doc) await this.showVersionsOf(doc);
    }
    if (picked === DUPLICATE) await duplicateMemo(this.conveniences, id);
    if (picked === REVEAL_IN_FINDER) await revealFile(this.conveniences, { kind: "memo", id });
    if (picked === COPY_PATH) await copyPath(this.conveniences, { kind: "memo", id });
    const to = movePick(picked);
    if (to !== null) await moveMemo(this.conveniences, id, to);
  }

  /** 「복제」 and 「다른 워크스페이스로 이동」 for several rows picked, one after another; the status
   * bar counts them. */
  private async actOnMany(
    infos: MemoInfo[],
    picked: string | null,
    targets: WorkspaceListItem[],
  ): Promise<void> {
    const ids = infos.map((info) => info.id);
    const to = movePick(picked);
    if (picked === DUPLICATE) {
      const { results, error } = await eachInTurn(ids, (id) =>
        duplicateMemo(this.conveniences, id),
      );
      if (results.length) this.statusBar.setMessage(duplicatedManyText(results.length));
      if (error !== undefined) throw error;
    } else if (to !== null) {
      const { results, error } = await eachInTurn(ids, (id) => moveMemo(this.conveniences, id, to));
      const name = targets.find((item) => item.path === to)?.name ?? to;
      const said = moveSummary(results, name);
      if (said) this.statusBar.setMessage(said.text, said.tone);
      if (error !== undefined) throw error;
    }
  }

  /** 「맨 위에 고정」 pins every memo picked, 「고정 해제」 frees them (list keyboard spec 「문맥
   * 메뉴」). */
  private async pinMemos(infos: MemoInfo[]): Promise<void> {
    const pin = pinsAll(infos);
    const { error } = await eachInTurn(
      infos.filter((info) => Boolean(info.pinned) !== pin).map((info) => info.id),
      async (id) => {
        const pinned = await this.backend.setMemoPinned(id, pin);
        this.memoList.upsert(pinned);
        // An open tab's info goes back into the list with each change of its own.
        const doc = this.memoTab(id);
        doc?.follow(pinned, doc.infoChanges);
      },
    );
    if (error !== undefined) throw error;
  }

  /** The sidebar's rename: of a memo open in this window, through its tab (saved first, as the
   * menu's); of one that is not, here — in another window, that window's tab follows the listing
   * (`followListing`) and its writes, which go by ID, land in the renamed file. */
  async renameMemo(id: string): Promise<void> {
    const info = this.memoList.get(id);
    if (!info) return;
    const name = await promptText("이름 바꾸기", info.file, "이름 바꾸기");
    if (this.focused.tabs.active) this.focused.view.focus();
    const file = name?.trim();
    if (!file || file === info.file) return;
    const doc = this.memoTab(id);
    if (doc) return doc.rename(file);
    this.memoList.upsert(await this.backend.renameMemo(id, file));
  }

  private async refreshSwitcher(): Promise<void> {
    try {
      const list = await this.backend.listWorkspaces();
      this.switcherList = switcherItems(list, this.workspacePath);
      // Hidden or not, this window's workspace names the button.
      const current = list.find((item) => item.path === this.workspacePath);
      this.switcher.render(
        this.switcherList,
        (current?.name ?? this.workspaceName).normalize("NFC"),
      );
    } catch (error) {
      console.warn(error);
    }
  }

  /** The switcher and ⌃1 – ⌃9: this window shows the workspace at `path`. The backend has the window
   * write its tabs (`onFlush`), then reloads it; a workspace another window shows comes forward
   * instead. */
  private async switchTo(path: string): Promise<void> {
    // The window answered a close or a switch: it has no tabs left to write.
    if (this.leaving) return;
    this.mark("switch-click");
    // ⌃1 – ⌃9 take no focus, and a workspace another window shows comes forward without a round
    // (`onFlush`) to end the composition.
    await this.settleCompositions();
    try {
      await this.backend.switchWorkspace(path);
    } catch (error) {
      this.report(error);
      // The folder may be gone since the list was read: ask again so the switcher drops it.
      void this.refreshSwitcher();
    }
  }

  /** The switcher's 「새 워크스페이스…」 and the menu's: a workspace made wherever it is asked for opens in
   * this window. */
  private async newWorkspace(): Promise<void> {
    if (this.leaving) return;
    const name = (await promptText(NEW_WORKSPACE_NAME, "", "만들기"))?.trim();
    if (!name) {
      if (this.focused.tabs.active) this.focused.view.focus();
      return;
    }
    try {
      await this.backend.switchWorkspace(await this.backend.createWorkspace(name));
    } catch (error) {
      this.report(error);
    }
  }

  /** 「빠른 열기…」 (spec 2026-11-14): what is picked opens where 「한 메모는 한 자리에」 says, as
   * from the memo list; a command runs as its menu item. */
  private async quickOpen(): Promise<void> {
    // The window answered a close or a switch: what it lists is the workspace it leaves.
    if (this.leaving) return;
    const choice = await this.screens.quickOpen({
      memos: this.memoList.all,
      externals: this.backend.listOpenExternals(),
      commands: this.shortcuts ? commandItems(this.shortcuts) : [],
    });
    if (choice?.kind === "memo") await this.openMemo(choice.id);
    else if (choice?.kind === "external") await this.openExternal(choice.path);
    else if (choice?.kind === "command") await this.runMenuCommand(choice.id);
  }

  /** 「워크스페이스 열기…」: the switcher's list, in a sidebar expanded for it if it was collapsed. */
  private openSwitcher(): void {
    if (this.sidebarCollapsed) this.setSidebarCollapsed(false);
    this.switcher.open();
  }

  /** Opens the settings screen at `section`, or at the one seen last. */
  private async showSettings(section?: SettingsSection): Promise<void> {
    // One screen at a time, whoever asks: a second ⌘, behind it is `onMenu`'s to drop.
    if (this.settingsOpen) return;
    this.settingsOpen = true;
    await this.screens.openSettings({
      backend: this.backend,
      onConfigChanged: (handler) => {
        this.configListeners.add(handler);
        return () => this.configListeners.delete(handler);
      },
      onWorkspacesChanged: (handler) => {
        this.workspaceListeners.add(handler);
        return () => this.workspaceListeners.delete(handler);
      },
      section: section ?? this.settingsSection,
      onSection: (section) => (this.settingsSection = section),
    });
    this.settingsOpen = false;
    if (this.focused.tabs.active) this.focused.view.focus();
  }

  /** 「이전 버전…」 (spec 「백업」 복원): the active memo's backed-up versions. The one picked
   * replaces the text as a single edit — ⌘Z takes it back — and saves like any edit. */
  async showVersions(): Promise<void> {
    // A second pick while the first is still listing — no dialog is up yet for `onMenu` to
    // drop it behind — must not stack a second dialog.
    if (this.versionsOpen) return;
    this.versionsOpen = true;
    try {
      await this.pickVersion();
    } finally {
      this.versionsOpen = false;
    }
    if (this.focused.tabs.active) this.focused.view.focus();
  }

  /** Calls `changed` at every change of `doc` until the returned function is called: a dialog that
   * shows it is open. */
  private followDoc(doc: Doc, changed: (change: Change) => void): () => void {
    const listener = (each: Doc, change: Change) => {
      if (each === doc) changed(change);
    };
    this.docListeners.add(listener);
    return () => this.docListeners.delete(listener);
  }

  /** 「비교…」 on the conflict banner (`compare`). The window follows the file: written again while it is open,
   * it shows the new text and says so; gone, or no text any more, it goes and leaves the banner to
   * ask. An answer counts only for the text on show (`Doc.answer`). */
  private async showCompared(doc: Doc, open: NonNullable<Screens["openCompare"]>): Promise<void> {
    // Pressed again before the window was up.
    if (this.comparing) return;
    this.comparing = true;
    try {
      await this.settle(doc);
      const first = await doc.compared();
      const long = (both: Compared) =>
        Math.max(both.mine.length, both.theirs.text.length) > MAX_COMPARED;
      if (!first || long(first)) {
        this.statusBar.setMessage(first ? TOO_LONG_TO_COMPARE : NOT_COMPARABLE);
        return;
      }
      const view = new Store<ComparedView>({
        ...first,
        name: doc.title,
        again: false,
        over: false,
      });
      let answering = false;
      let request = 0;
      const look = async () => {
        const mine = ++request;
        const both = await doc.compared();
        // Overtaken by a later look, whose answer may already be on show.
        if (mine !== request) return;
        if (!both || long(both)) return view.set({ over: true });
        const same = both.theirs.text === view.get().theirs.text && both.mine === view.get().mine;
        view.set({ ...both, again: view.get().again || !same });
      };
      const unfollow = this.followDoc(doc, (change) => {
        if (change === "info") view.set({ name: doc.title });
        // An answer takes the banner away itself, and looks again when it was not taken.
        else if (
          !answering &&
          (change === "theirs" || change === "banner" || change === "reloaded")
        )
          void look();
      });
      const pick = async (side: Kept) => {
        answering = true;
        try {
          if (await doc.answer(side, view.get().theirs)) return true;
        } catch (error) {
          // The banner is still there to answer.
          this.report(error);
          return true;
        } finally {
          answering = false;
        }
        await look();
        return false;
      };
      await open(view, pick).finally(unfollow);
    } finally {
      this.comparing = false;
    }
    if (this.focused.tabs.active) this.focused.view.focus();
  }

  /** 「이전 버전…」 of a tab's or a memo row's menu: the memo comes on show first, as its restored text
   * will be what the person looks for. */
  private async showVersionsOf(doc: MemoDoc): Promise<void> {
    if (!this.docs.includes(doc)) return;
    await this.showTab(doc);
    if (this.focused.tabs.active === doc) await this.showVersions();
  }

  private async pickVersion(): Promise<void> {
    const pane = this.focused;
    const doc = pane.tabs.active;
    if (doc) await doc.ensureLoaded();
    if (!(doc instanceof MemoDoc) || doc !== pane.tabs.active || !doc.state || doc.problem) {
      this.statusBar.setMessage(VERSIONS_ONLY_IN_MEMOS);
      return;
    }
    const versions = await this.backend.listVersions(doc.info.id);
    if (!versions.length) {
      this.statusBar.setMessage(NO_VERSIONS);
      return;
    }
    const read = async (version: Version) => {
      const bytes = await this.backend.readVersion(version.snapshot, version.file);
      const decoded = decodeText(bytes);
      if (!decoded) throw new Error("텍스트로 열 수 없는 버전입니다");
      return decoded.text;
    };
    const now = (): Current => ({
      name: doc.title,
      text: this.docs.includes(doc) ? (doc.state?.doc.toString() ?? null) : null,
    });
    const current = new Store(now());
    const unfollow = this.followDoc(doc, () => current.set(now()));
    const picked = await this.screens.openVersions(versions, read, current).finally(unfollow);
    // The tab may have closed while the dialog was open: its text goes nowhere then.
    if (!picked || !this.docs.includes(doc)) return;
    doc.restoreText(picked.text);
    // A preview shows the text it was given; give it the restored one.
    const shown = this.paneOf(doc);
    if (doc === shown.tabs.active && doc.mode === "preview") shown.show(doc);
  }

  private reconfigureFont(doc: Doc): void {
    if (!doc.state) return;
    const effects = [fontEffect(this.editorFont())];
    const pane = this.paneOf(doc);
    if (doc === pane.tabs.active && pane.view.state === doc.state) pane.view.dispatch({ effects });
    else doc.state = doc.state.update({ effects }).state;
  }

  private reconfigureMenuKeys(doc: Doc): void {
    if (!doc.state) return;
    const effects = [menuKeysEffect(this.menuKeys)];
    const pane = this.paneOf(doc);
    if (doc === pane.tabs.active && pane.view.state === doc.state) pane.view.dispatch({ effects });
    else doc.state = doc.state.update({ effects }).state;
  }

  /** Gives `doc`'s state the effects `effects` makes for it, shown or not. Tabs of a viewer have
   * no editor state and are left alone. */
  private reconfigure(doc: Doc, effects: (state: EditorState) => StateEffect<unknown>[]): void {
    if (!doc.state) return;
    const pane = this.paneOf(doc);
    if (doc === pane.tabs.active && pane.view.state === doc.state)
      pane.view.dispatch({ effects: effects(doc.state) });
    else doc.state = doc.state.update({ effects: effects(doc.state) }).state;
  }

  /** Tabs of a viewer have no editor state: only text tabs carry a gutter. */
  private reconfigureLineNumbers(doc: Doc): void {
    if (!doc.state) return;
    const effects = [lineNumbersEffect(this.settings.editor.lineNumbers)];
    const pane = this.paneOf(doc);
    if (doc === pane.tabs.active && pane.view.state === doc.state) pane.view.dispatch({ effects });
    else doc.state = doc.state.update({ effects }).state;
  }

  private reconfigureLanguage(doc: Doc): void {
    if (!doc.state) return;
    const effects = [
      languageEffect(doc.fileName, this.languageOf(doc)?.id),
      languageDataEffect(doc.languageData),
      highlightEffect(this.highlightFor(doc, doc.state.doc.length)),
    ];
    const pane = this.paneOf(doc);
    if (doc === pane.tabs.active && pane.view.state === doc.state) pane.view.dispatch({ effects });
    else doc.state = doc.state.update({ effects }).state;
    if (doc === pane.tabs.active && pane === this.focused) this.showLanguage(doc);
  }

  /** The status bar's language; a button for a tab showing text. */
  private showLanguage(doc: Doc): void {
    const label = languageLabelFor(this.languageOf(doc), doc.fileName);
    // A trashed memo is read-only, and a memo's language is its file's extension.
    const editable = doc.state && !doc.problem && doc.kind !== "trashed";
    this.statusBar.setLanguage(label, editable ? () => void this.pickLanguageFor(doc) : undefined);
  }

  private async pickLanguageFor(doc: Doc): Promise<void> {
    const current = this.languageOf(doc)?.id ?? null;
    const picked = await this.screens.pickLanguage(this.registry.languages, current);
    this.paneOf(doc).view.focus();
    if (!picked || picked.id === current) return;
    try {
      await doc.changeLanguage(picked);
    } catch (error) {
      this.report(error);
    }
  }

  /** Another window changed the memo list: a burst of them (typing that renames a memo, an
   * import of many files) is read once. */
  private memosChanged(): void {
    if (this.memosChangedSoon !== null) return;
    this.memosChangedSoon = window.setTimeout(() => {
      this.memosChangedSoon = null;
      void this.refreshMemos();
    }, MEMOS_GATHER_MS);
  }

  /** Numbers the memo listings: only the latest one's answer is shown. */
  private memoReads = 0;
  /** The latest listing, which the ones it overtook wait for. */
  private memosRead: Promise<void> = Promise.resolve();

  private refreshMemos(): Promise<void> {
    this.memosRead = this.readMemos(++this.memoReads);
    return this.memosRead;
  }

  private async readMemos(read: number): Promise<void> {
    try {
      const asked = this.docs.flatMap((doc) =>
        doc instanceof MemoDoc ? [[doc, doc.infoChanges] as const] : [],
      );
      const edits = this.memoList.edits;
      const memos = await this.backend.listMemos();
      // Overtaken: a later listing is out, and its answer is the newer whichever comes first.
      if (read !== this.memoReads) return this.memosRead;
      // The window changed the list itself meanwhile (a new memo, one trashed, a save's new name):
      // this answer may have been read before that and would undo it, so the list is read again.
      if (edits !== this.memoList.edits) return this.refreshMemos();
      this.memoList.setMemos(memos);
      if (!this.memosLoaded) this.mark("memos-listed");
      const listed = new Map(memos.map((memo) => [memo.id, memo]));
      for (const [doc, changes] of asked) {
        const memo = listed.get(doc.info.id);
        if (memo && this.docs.includes(doc)) doc.follow(memo, changes);
      }
    } catch (error) {
      this.report(error);
      return;
    }
    if (this.memosLoaded) return;
    this.memosLoaded = true;
    try {
      await this.restoreSession();
    } catch (error) {
      // The next listing tries again: a window that never restores never writes its session.
      this.memosLoaded = false;
      this.report(error);
      return;
    }
    await this.drainPending();
  }

  report(error: unknown): void {
    console.error(error);
    this.statusBar.setMessage(describeError(error), "error");
  }

  /** What the window lends Finder, the clipboard, a memo's copy and its move
   * (`src/app/conveniences.ts`). */
  private get conveniences(): ConvenienceHost {
    return {
      backend: this.backend,
      memoTab: (id) => this.memoTab(id),
      closeMemoTab: async (doc) => {
        await settleComposition(this.viewOf(doc));
        if (!this.docs.includes(doc)) return null;
        return this.closeDoc(doc);
      },
      removeListed: (id) => this.memoList.remove(id),
      upsertListed: (info) => this.memoList.upsert(info),
      say: (text, tone) => this.statusBar.setMessage(text, tone),
    };
  }
}

/** The file of `doc`'s tab, as Finder and the clipboard are asked about it. */
function fileTarget(doc: Doc): FileTarget {
  if (doc instanceof ExternalDoc) return { kind: "external", path: doc.path };
  return doc instanceof TrashDoc
    ? { kind: "trashed", id: doc.info.id }
    : { kind: "memo", id: (doc as MemoDoc).info.id };
}
