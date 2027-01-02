/** What the frontend asks of the native side (src-tauri/src/app/commands.rs). The app runs on
 * `TauriBackend`; the browser preview and the UI tests run on `FakeBackend`, an in-memory
 * stand-in with the same behaviour. */

export type FileKind = "text" | "image" | "video" | "audio" | "document";

export interface MemoInfo {
  id: string;
  file: string;
  autoTitle: boolean;
  language?: string;
  modifiedMs: number;
  size: number;
  kind: FileKind;
  /** At the top of the memo list (spec 2026-10-30 「고정」); left out when not. */
  pinned?: boolean;
  /** When it was last on show on this device; left out when never (spec 2026-10-30 「정렬」). */
  viewedMs?: number;
  /** The start of a text memo's text for the memo list (`workspace::preview` in Rust). */
  preview?: string;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  /** The window's title: the name, numbered from the workspace's second window on. */
  title: string;
  path: string;
  deviceId: string;
}

/** A dropped image file as a Markdown memo links it (`workspace::images::ImportedImage`): the
 * name in the root, and the memo info of the copy when one was made — none for a file directly
 * in the root, which is linked as it is. */
export interface ImportedImage {
  file: string;
  memo?: MemoInfo;
}

export interface ExternalInfo {
  path: string;
  exists: boolean;
  size: number;
  kind: FileKind;
  /** An unsaved draft is waiting; `diskChanged` says the file changed after editing started. */
  draft: { diskChanged: boolean } | null;
}

/** What a `tote` request left for this window: something to open, or why it failed — or a new
 * version to ask about now (the menu's check: `AppCore::offer_update` in src-tauri/src/app/mod.rs)
 * or to put the update button up for (`AppCore::announce_update`), or that it is no longer offered
 * (`AppCore::withdraw_update`). */
export type PendingOpen =
  | { kind: "memo"; id: string }
  | { kind: "external"; path: string }
  | { kind: "notice"; message: string }
  | ({ kind: "update" } & UpdateOffer)
  | { kind: "updateFound"; version: string }
  | { kind: "updateGone" }
  /** 빠른 메모: a new memo as ⌘N makes one (src-tauri/src/app/quick_note.rs). */
  | { kind: "newMemo" };

/** A release newer than this one (`UpdateOffer` in src-tauri/src/app/update.rs). */
export interface UpdateOffer {
  version: string;
  current: string;
  /** The release notes; `null` when the release has none. */
  notes: string | null;
  /** How far this run went with an update (`OfferStatus`): another window is downloading it, or
   * one is installed and only the restart is left. */
  status: "available" | "installing" | "installed";
}

/** How far `installUpdate` is: bytes downloaded (`total` unknown without a length), then the
 * install. */
export type UpdateProgress =
  | { kind: "progress"; done: number; total: number | null }
  | { kind: "installing" };

/** An item of `showPopupMenu`; with `checked` it is a check item, ticked or not. With
 * `separator` it is a line between items, whose `id` and `text` are not read. With `items` it is a
 * submenu named `text`: picking one of them answers with that item's `id`. */
export interface PopupMenuItem {
  id: string;
  text: string;
  /** The shortcut shown beside a plain item's name, as a Tauri accelerator. */
  accelerator?: string;
  checked?: boolean;
  separator?: boolean;
  items?: PopupMenuItem[];
}

/** A point in the window, in CSS pixels from its top left corner. */
export interface MenuPoint {
  x: number;
  y: number;
}

/** The line between a pop-up menu's items. */
export const MENU_SEPARATOR: PopupMenuItem = { id: "", text: "", separator: true };

/** A memo in the workspace's trash (`TrashedInfo` in src-tauri/src/workspace/trash.rs). `file` is
 * its name when it was trashed; `deletedMs` when, on the native side's clock. */
export interface TrashedInfo {
  id: string;
  file: string;
  deletedMs: number;
  autoTitle: boolean;
  language?: string;
  pinned?: boolean;
  kind: FileKind;
}

/** What `trashMemo` did (`TrashOutcome` in src-tauri/src/app/commands.rs): moved it, or left it
 * because another window has it open — that window was asked to save, close and trash it
 * (`onTrashRequest`). */
export type TrashOutcome = { kind: "trashed"; item: TrashedInfo } | { kind: "elsewhere" };

/** What `moveMemoTo` did (`MoveOutcome` in src-tauri/src/app/conveniences.rs): moved it — `info`
 * as the target lists it, `workspace` the target's name — or left it because another window has it
 * open, which was asked to save, close and move it (`onMoveRequest`). */
export type MoveOutcome =
  | { kind: "moved"; info: MemoInfo; workspace: string }
  | { kind: "elsewhere" };

/** A file Finder and the clipboard are asked about (`FileTarget` in
 * src-tauri/src/app/conveniences.rs): the native side makes its path. */
export type FileTarget =
  | { kind: "memo"; id: string }
  | { kind: "external"; path: string }
  | { kind: "trashed"; id: string };

/** A tab as every window names it (src-tauri/src/app/places.rs): a memo of this window's
 * workspace, or an external file. */
export type TabRef = { kind: "memo"; id: string } | { kind: "external"; path: string };

/** A file a viewer or the large text viewer reads, named the way the tabs name them. */
export type FileSource = { kind: "memo"; id: string } | { kind: "external"; path: string };

// --- Large text viewer (src-tauri/src/files/text.rs) ----------------------------------------

export interface TextScan {
  size: number;
  lineCount: number;
  checkpoints: number[];
  longestLine: number;
}

export interface TextQuery {
  query: string;
  caseSensitive: boolean;
  regex: boolean;
}

export interface TextMatch {
  line: number;
  column: number;
}

export interface TextSearch {
  matches: TextMatch[];
  done: boolean;
  cancelled: boolean;
}

// --- Workspace search (src-tauri/src/search/mod.rs) ------------------------------------------

/** The same shape as the large text viewer's query. */
export type SearchQuery = TextQuery;

/** `TOTE_PERF_SEARCH` (and `TOTE_PERF_SEARCH_REGEX=1`) of a measurement run. */
export interface PerfSearch {
  query: string;
  regex: boolean;
}

/** `enabled`: the app runs with `TOTE_PERF=1`, so marks are kept — otherwise none are sent. */
export interface PerfConfig {
  enabled: boolean;
  search: PerfSearch | null;
}

/** A matching line (`Match`). A line with several matches is one, at the first. */
export interface SearchMatch {
  /** 0-based. */
  line: number;
  /** Characters before the match in the whole line — not in `text`, which may be cut. */
  column: number;
  /** At most 160 characters around the match; a cut end is marked with `…`. */
  text: string;
  /** Context lines, cut the same way. A line between two close matches is only in the earlier
   * one's `after`. */
  before: string[];
  after: string[];
}

/** A memo the memo list's filter found by its content: its first match (`ContentHit`). */
export interface ContentHit {
  memoId: string;
  /** 0-based. */
  line: number;
  /** Characters before the match in the whole line. */
  column: number;
  /** The line, cut like a search match's `text`. */
  text: string;
}

/** One file's matches as soon as it is done, in no fixed order, then one `done`. */
export type SearchEvent =
  | { kind: "file"; memoId: string; file: string; matches: SearchMatch[] }
  | { kind: "done"; filesSearched: number; truncated: boolean; cancelled: boolean };

// --- Extensions (src-tauri/src/extensions/registry.rs) ---------------------------------------

export interface ExtensionSummary {
  id: string;
  version: string;
  displayName: string;
  source: "bundled" | "user";
  enabled: boolean;
  path: string;
  /** When the folder was made (ms). A same-version replace changes it. Absent in the fake's
   * bundled list. */
  modified?: number;
}

export interface GrammarInfo {
  scopeName: string;
  path: string;
  embeddedLanguages: Record<string, string>;
}

export interface LanguageInfo {
  id: string;
  /** The id of the extension contributing it. */
  extension: string;
  aliases: string[];
  /** Lower-case, without the dot. */
  extensions: string[];
  filenames: string[];
  firstLine: string | null;
  configuration: string | null;
  grammar: GrammarInfo | null;
}

export interface ThemeInfo {
  extension: string;
  label: string;
  /** VS Code's `uiTheme`: `vs` (light), `vs-dark`, `hc-black`, `hc-light`. */
  uiTheme: string;
  path: string;
}

export type ViewerKind = "primary" | "preview";

export interface ViewerInfo {
  extension: string;
  id: string;
  kind: ViewerKind;
  extensions: string[];
  entry: string;
}

export interface ExtensionProblem {
  path: string;
  message: string;
}

export interface GrammarRef {
  extension: string;
  language: string | null;
  scopeName: string;
  path: string;
  embeddedLanguages: Record<string, string>;
}

export interface ExtensionRegistry {
  extensions: ExtensionSummary[];
  /** In precedence order: the first language claiming a file wins. */
  languages: LanguageInfo[];
  /** Every grammar, for `include` lookups by scope name. */
  grammars: GrammarRef[];
  themes: ThemeInfo[];
  viewers: ViewerInfo[];
  problems: ExtensionProblem[];
}

export interface ThemeRef {
  extension: string;
  label: string;
}

/** Whether the app follows the OS appearance or keeps one (`ThemeMode` in src-tauri/src/appdata.rs):
 * each appearance draws with its bundled default theme. */
export type ThemeMode = "auto" | "light" | "dark";

/** What the 「테마」 picker holds (`ThemeChoice` in src-tauri/src/appdata.rs): a mode, or one theme
 * of the registry drawn whatever the OS appearance. One the registry does not have draws as auto. */
export type ThemeChoice = ThemeMode | ThemeRef;

/** `settings.json` (src-tauri/src/appdata.rs). The Rust side leaves `workspaceRoot` out of the
 * JSON when it is unset, so it arrives as `undefined` rather than `null`. */
export interface Settings {
  workspaceRoot?: string | null;
  /** Rust also keeps a theme per appearance an older build saved (`light`, `dark`); nothing reads
   * them (spec 「테마」). */
  theme: { mode: ThemeChoice };
  extensions: { disabled: string[]; precedence: "user" | "bundled" };
  editor: EditorSettings;
  /** The check for a new version at launch (src-tauri/src/app/update.rs). */
  updates: UpdateSettings;
  sidebar: SidebarSettings;
  /** The trash's automatic emptying: memos trashed more than `retentionDays` days ago go for good;
   * `null` keeps them (`TrashSettings` in src-tauri/src/appdata.rs). */
  trash: { retentionDays: number | null };
  /** Command id → the shortcut it has instead of its default, `null` for none. Rust leaves it out
   * of the JSON when nothing is saved. Read the shortcuts from `Backend.shortcutTable()`. */
  shortcuts?: Record<string, string | null>;
  /** Global command id → its shortcut instead of the default, `null` for none. Rust leaves it out
   * when nothing is saved. Read them from `Backend.globalShortcutTable()`. */
  globalShortcuts?: Record<string, string | null>;
  /** The menu bar icon (`TraySettings` in src-tauri/src/appdata.rs). Absent in an old fake seed. */
  tray?: { visible: boolean };
}

/** `UpdateSettings` in src-tauri/src/appdata.rs. */
export interface UpdateSettings {
  autoCheck: boolean;
  /** Absent in an old fake seed; Rust reads a missing or unknown one as stable. */
  channel?: UpdateChannel;
}

/** Which releases an update may be (`UpdateChannel` in src-tauri/src/appdata.rs): `preview` takes
 * the prereleases too. */
export type UpdateChannel = "stable" | "preview";

/** The memo list's order (`SortOrder` in src-tauri/src/appdata.rs). */
export type MemoSort =
  | "modified-desc"
  | "modified-asc"
  | "viewed-desc"
  | "viewed-asc"
  | "name-asc"
  | "name-desc";

/** `SidebarSettings` in src-tauri/src/appdata.rs: one for every window and workspace. */
export interface SidebarSettings {
  /** A second line under each memo's name with the start of its text. */
  preview: boolean;
  sort: MemoSort;
}

/** `EditorSettings` in src-tauri/src/appdata.rs. `fontFamily` is empty for the stylesheet's own. */
export interface EditorSettings {
  lineNumbers: boolean;
  /** 11–24; Rust clamps what a patch asks for. */
  fontSize: number;
  fontFamily: string;
  /** Soft wrap; a tab with a line over `WRAP_LIMIT` (src/app/docs.ts) does not wrap whatever it says. */
  wrap: boolean;
  indent: EditorIndent;
  /** The status bar's character count. */
  charCount: boolean;
  /** The fold markers beside the line numbers. */
  foldGutter: boolean;
}

/** What Tab and the automatic indentation put in (`Indent` in src-tauri/src/appdata.rs). */
export type EditorIndent = "spaces-2" | "spaces-4" | "tab";

/** The editor settings as Rust reads a file that has none of them. */
export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  lineNumbers: true,
  fontSize: 14,
  fontFamily: "",
  wrap: true,
  indent: "spaces-2",
  charCount: false,
  foldGutter: true,
};

/** The smallest and largest editor font size (`FONT_SIZES` in src-tauri/src/appdata.rs). */
export const EDITOR_FONT_SIZE_MIN = 11;
export const EDITOR_FONT_SIZE_MAX = 24;

/** The trash's days, from 1 to 3650, 60 unless set (`TrashSettings` in src-tauri/src/appdata.rs). */
export const TRASH_DAYS_MIN = 1;
export const TRASH_DAYS_MAX = 3650;
export const TRASH_DAYS_DEFAULT = 60;

/** `WorkspaceRoots` in src-tauri/src/app/commands.rs: absolute paths, and the default as the
 * settings screen shows it (home as `~`). */
export interface WorkspaceRoots {
  current: string;
  default: string;
  defaultShown: string;
}

/** The settings fields one change names (`SettingsPatch` in src-tauri/src/appdata.rs). A key left
 * out is kept as it is; `null` clears it. */
export interface SettingsPatch {
  workspaceRoot?: string | null;
  themeMode?: ThemeChoice;
  precedence?: "user" | "bundled";
  editorLineNumbers?: boolean;
  editorFontSize?: number;
  editorFontFamily?: string;
  editorWrap?: boolean;
  /** Refused (`bad-request`) when it is none of the three. */
  editorIndent?: EditorIndent;
  editorCharCount?: boolean;
  editorFoldGutter?: boolean;
  updatesAutoCheck?: boolean;
  /** Changed, the update found is taken back (`updateGone`) and the new channel is checked. */
  updatesChannel?: UpdateChannel;
  sidebarPreview?: boolean;
  sidebarSort?: MemoSort;
  /** Days, which Rust rounds and holds to 1–3650, less than one being off; `null` is off. */
  trashRetentionDays?: number | null;
  /** The whole map: a command left out goes back to its default. Refused (`bad-request`) when an
   * entry breaks a rule (`shortcuts::validate` in src-tauri/src/shortcuts.rs). */
  shortcuts?: Record<string, string | null>;
  /** The saved map `shortcuts` was made from. When it is no longer the saved one (another window
   * saved meanwhile), the whole patch is refused with `bad-request` "shortcuts changed". */
  shortcutsExpected?: Record<string, string | null>;
  /** The whole global map: a command left out goes back to its default. Refused (`bad-request`)
   * when an entry cannot stand beside the app shortcuts the patch leaves
   * (`global_shortcuts::validate` in src-tauri/src/global_shortcuts.rs). */
  globalShortcuts?: Record<string, string | null>;
  trayVisible?: boolean;
}

/** `ShortcutTable` in src-tauri/src/shortcuts.rs. Shortcuts are Tauri accelerators
 * (`CmdOrCtrl+Shift+N`). */
export interface ShortcutTable {
  /** Every app command, in menu order. */
  commands: ShortcutCommand[];
  /** Shortcuts no command may take. */
  fixed: FixedShortcut[];
}

export interface ShortcutCommand {
  id: string;
  /** The menu item's name. */
  label: string;
  /** The submenu it is in. */
  menu: string;
  default: string | null;
  /** Set when its default gives way to a key saved for another command, instead of beating it. */
  yields?: true;
  /** Set when its default is not in force because a saved key has it: `current` is empty without
   * an entry in the saved map, unlike an entry of the person's. */
  yielded?: true;
  /** The shortcut it has now: a saved one, else the default. */
  current: string | null;
}

export interface FixedShortcut {
  name: string;
  accelerator: string;
}

/** `GlobalShortcutTable` in src-tauri/src/global_shortcuts.rs: the shortcuts heard while another
 * app is in front. */
export interface GlobalShortcutTable {
  commands: GlobalShortcutCommand[];
}

export interface GlobalShortcutCommand {
  id: string;
  label: string;
  default: string;
  /** The shortcut it has now: a saved one, else the default unless that gave way. */
  current: string | null;
  /** Set when its default is not in force because an app command has the key. */
  yielded?: true;
  /** Why macOS has not taken its shortcut; absent when it has. */
  problem?: string;
}

export interface WorkspaceListItem {
  name: string;
  path: string;
  open: boolean;
  /** How many windows show it. */
  windows: number;
  /** In the recent list, but its folder or `.tote/workspace.json` is gone. */
  missing: boolean;
  /** Its place in the set order, from 0, the hidden ones counted too, so not its ⌃ number.
   * `null` when `missing`. */
  order: number | null;
  /** Left out of the switcher; the settings' 워크스페이스 section lists it and shows it again. */
  hidden: boolean;
  /** Its ID can be read, so the order file can name it. */
  orderable: boolean;
}

/** A memo's copy in a backup snapshot (`Version` in src-tauri/src/backup/versions.rs).
 * `snapshot` is the folder name, `YYYYMMDD-HHMMSS` in local time. `until` is the last snapshot
 * holding the same text; it equals `snapshot` when the text was backed up once. */
export interface Version {
  snapshot: string;
  until: string;
  file: string;
  size: number;
  sha256: string;
}

/** What another app did to a workspace's files (`Change` in src-tauri/src/workspace/mod.rs). */
export type WorkspaceChange =
  | { kind: "modified"; id: string }
  | { kind: "added"; id: string; file: string }
  | { kind: "removed"; id: string; file: string }
  | { kind: "renamed"; id: string; from: string; to: string };

/** What another app did to an open external file (`ExternalState` in src-tauri/src/persist/external.rs). */
export type ExternalState = "modified" | "removed";

/** The payload of `tote://outside` (`OutsideChange` in src-tauri/src/app/mod.rs). `path` is the
 * path the window gave `watchExternal`. */
export type OutsideChange =
  | { kind: "workspace"; changes: WorkspaceChange[] }
  | { kind: "external"; path: string; state: ExternalState };

/** What a flush round is for (`FlushGoal::kind` in src-tauri/src/app/flush.rs): the window
 * closes, the window switches its workspace, or the app quits. */
export type FlushGoal = "close" | "switch" | "quit";

export interface WindowFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The codes `CommandError` can carry (src-tauri/src/app/commands.rs). */
export const BACKEND_ERROR_CODES = [
  "not-a-workspace",
  "already-exists",
  "invalid-name",
  "unknown-memo",
  "not-found",
  "bad-request",
  "io",
  "app",
  "no-workspace",
  "already-installed",
  "invalid-extension",
  "window-busy",
  // A read refused after the file's first bytes: it is not text (`persist::read_text`).
  "not-text",
  // A read refused by the file's size, over the editor's limit (`persist::read_editable_text`).
  "too-large",
  // A save refused because the file holds another app's text the editor has not read
  // (`persist::Conflict`). Nothing was written: the tab asks which to keep, it does not retry.
  "conflict",
  // The update's (src-tauri/src/app/commands.rs `install_update`, `restart_for_update`).
  "no-update",
  "other-update",
  "update-failed",
  "not-installed",
  "busy",
  "installing",
  // A workspace a window shows or is opening is not renamed or trashed (src-tauri/src/app/conveniences.rs).
  "workspace-open",
  // A memo does not move into a workspace a window is being opened on (the same file).
  "workspace-opening",
] as const;
export type BackendErrorCode = (typeof BACKEND_ERROR_CODES)[number];

/** A rejected call. `code` comes from `CommandError` on the Rust side. */
export class BackendError extends Error {
  readonly code: BackendErrorCode;

  constructor(code: BackendErrorCode, message: string) {
    super(message);
    this.name = "BackendError";
    this.code = code;
  }
}

export function errorCode(err: unknown): BackendErrorCode | null {
  return err instanceof BackendError ? err.code : null;
}

/** What the native side tells a page about its window before the page runs. */
export interface WindowStart {
  label: string;
  /** The window's title bar is overlaid (macOS): the tab row sits on the traffic-light line. */
  macTitlebar: boolean;
  /** The sidebar was collapsed in the window's saved layout. */
  sidebarCollapsed: boolean;
  /** The sidebar's width in the window's saved layout, 240 when it holds none it can use. */
  sidebarWidth: number;
}

/** Whether a terminal finds this app's `tote` (`CliStatus` in src-tauri/src/cli/install.rs). `onPath`:
 * in the folder shells have on PATH; the other one the person may have to put there. `taken`: another
 * program's file has the place. */
export type CliStatus =
  | { state: "installed"; at: string; onPath: boolean }
  | { state: "missing" }
  | { state: "taken"; at: string };

export interface Backend {
  /** The same value every call; read once as the window starts. */
  windowStart(): WindowStart;
  /** Hands the pointer press that is going on to the system, which drags the window. */
  startWindowDrag(): Promise<void>;
  /** Zooms the window, or restores it from zoomed (the title bar's double click). */
  toggleWindowZoom(): Promise<void>;
  workspaceInfo(): Promise<WorkspaceInfo>;
  listMemos(): Promise<MemoInfo[]>;
  createMemo(): Promise<MemoInfo>;
  /** The memo's bytes. The native side counts the editor as holding them from here on: a save is
   * measured against the last read or write, whichever came later. */
  readMemo(id: string): Promise<Uint8Array>;
  /** Saves the memo — `conflict`, with the file left alone, when it holds anything but what the
   * editor last read or wrote there (a file gone is written again). With `overwrite` it is written
   * whatever it holds: the person chose their text (「내 버전」, 「다시 저장」). */
  writeMemo(id: string, bytes: Uint8Array, overwrite?: boolean): Promise<MemoInfo>;
  retitleMemo(id: string, stem: string): Promise<MemoInfo>;
  renameMemo(id: string, file: string): Promise<MemoInfo>;
  /** The memo came on show in a pane: its info with the viewed time now. Every window's list
   * follows. */
  memoViewed(id: string): Promise<MemoInfo>;
  /** Pins the memo to the top of the memo list, or lets it go; every window's list follows. */
  setMemoPinned(id: string, pinned: boolean): Promise<MemoInfo>;
  /** `detected`: the editor's automatic pick, which leaves a memo the person named as it is. */
  setMemoLanguage(id: string, language: string, ext: string, detected?: boolean): Promise<MemoInfo>;
  /** Removes an empty memo for good. `false`, with the memo left in the list, when its file holds
   * text: another app wrote into it. */
  deleteMemo(id: string): Promise<boolean>;
  /** Moves the memo to the workspace's trash. A memo another window has open stays where it is:
   * `elsewhere`, and that window hears `onTrashRequest`. Every window's memo list and trash
   * follow. */
  trashMemo(id: string): Promise<TrashOutcome>;
  /** The workspace's trash, most recently trashed first. */
  listTrash(): Promise<TrashedInfo[]>;
  /** A trashed memo's bytes; `not-text` as `readMemo`'s, `too-large` unread over the editor's
   * limit (`MAX_EDITOR_BYTES`). */
  readTrashed(id: string): Promise<Uint8Array>;
  /** Puts the memo back with its ID, pin and language, under the next free name when its own is
   * taken. */
  restoreMemo(id: string): Promise<MemoInfo>;
  /** Removes a trashed memo for good. */
  purgeTrashed(id: string): Promise<void>;
  /** Removes everything in the trash for good; how many memos went. */
  emptyTrash(): Promise<number>;
  importMemo(fileName: string, bytes: Uint8Array): Promise<MemoInfo>;
  importFile(path: string): Promise<MemoInfo>;
  /** Pasted image bytes saved in the root as `fileName`, or the next free name (` 2`, …): over
   * 20MB is `too-large`, a name that is not one plain image name `invalid-name` (image paste spec
   * 「백엔드 명령」). */
  saveImage(fileName: string, bytes: Uint8Array): Promise<MemoInfo>;
  /** A dropped image file copied into the root (the file itself untouched), under the same rules
   * as `saveImage`; a file directly in the root is not copied. */
  importImage(path: string): Promise<ImportedImage>;
  /** A copy of the memo beside it, `<name> 2.<ext>`: a new ID, no automatic titles, its language
   * and not its pin. `bytes` is the text of its tab, unsaved edits and all; without it the file is
   * copied. Every window's memo list follows. */
  duplicateMemo(id: string, bytes?: Uint8Array): Promise<MemoInfo>;
  /** Moves the memo to the workspace at `workspace` under a new ID. A memo another window has open
   * stays where it is: `elsewhere`, and that window hears `onMoveRequest`. The memo lists of both
   * workspaces' windows follow. */
  moveMemoTo(id: string, workspace: string): Promise<MoveOutcome>;
  /** Shows the file in Finder, selected; `not-found` when it is not there. */
  revealInFinder(target: FileTarget): Promise<void>;
  /** Puts the file's absolute path on the clipboard and returns it. */
  copyFilePath(target: FileTarget): Promise<string>;

  /** This window's layout in the session (`WindowSession`), `null` when it has none. */
  readWindowLayout(): Promise<string | null>;
  /** Writes this window's layout; the backend puts it in the session file with the layouts of the
   * workspace's other windows. */
  writeWindowLayout(json: string): Promise<void>;
  takePendingOpens(): Promise<PendingOpen[]>;
  /** Claims `tabs` for this window before it shows them (one memo or file in one place), one
   * answer each: false when another window has the tab. With `reveal`, that window comes forward
   * and shows it. */
  claimTabs(tabs: TabRef[], reveal: boolean): Promise<boolean[]>;
  /** This window closed the tab: another window may open it. */
  releaseTab(tab: TabRef): Promise<void>;
  /** The external files open in a tab of any window, by path (빠른 열기, spec 2026-11-14). */
  listOpenExternals(): Promise<string[]>;
  /** Moves the tab `ref` out of this window: `tab` is its session entry (`SessionTab`, as JSON).
   * Without `at` it goes into a new window of this workspace, which opens with it alone, a little
   * off this one. With `at`, the screen point it was let go on outside this window, it joins the
   * window of this workspace there (`"moved"`: that window gets it through `onAdopt`), else a new
   * window opens with its top-left corner there. A new window's tab has its place and its line in
   * the session before the window is made; when it cannot be made the tab stays here. */
  tearOffTab(tab: string, ref: TabRef, at?: { x: number; y: number }): Promise<"moved" | "window">;
  /** A native pop-up menu (a tab's, a memo row's, the sort's) at `at`, or at the pointer without
   * it: the `id` of the item picked, `null` when it closed without a pick. A menu opened from the
   * keys gives `at`, as the pointer can be anywhere. */
  showPopupMenu(items: PopupMenuItem[], at?: MenuPoint): Promise<string | null>;

  openExternal(path: string): Promise<ExternalInfo>;
  readExternal(path: string): Promise<Uint8Array>;
  readExternalDraft(path: string): Promise<Uint8Array>;
  keepExternalDraft(path: string, bytes: Uint8Array): Promise<void>;
  discardExternalDraft(path: string): Promise<void>;
  /** 「내 버전」 picked for a draft whose file changed: the file as it is now becomes what the
   * edits are measured against — for the ⌘S that follows, which is then refused only if the file
   * changes again, and for the draft, which no longer opens with the question. */
  rebaseExternal(path: string): Promise<void>;
  /** ⌘S. `conflict`, with the file and the draft left alone, when the file holds anything but
   * what editing started from or tote last read or saved; `overwrite` writes whatever it holds. */
  saveExternal(path: string, bytes: Uint8Array, overwrite?: boolean): Promise<void>;
  /** Changes other apps make to the file come as `onOutsideChange`. Counted: each call needs an
   * `unwatchExternal`. */
  watchExternal(path: string): Promise<void>;
  unwatchExternal(path: string): Promise<void>;

  /** The workspaces under the workspace root, most recently used first, then the recent ones that
   * are gone. The switcher sorts them by `order`. */
  listWorkspaces(): Promise<WorkspaceListItem[]>;
  /** Saves the switcher's order — every workspace under the root, by path — and the ones it hides;
   * every window's switcher follows (`onWorkspacesChanged`). */
  setWorkspaceOrder(order: string[], hidden: string[]): Promise<void>;
  /** Makes a workspace under the workspace root and returns its folder. No window opens on it:
   * the window that asked switches to it (`switchWorkspace`). */
  createWorkspace(name: string): Promise<string>;
  /** This window shows the workspace at `path`: `"focused"` when it shows it already or another
   * window showing it came forward (this window stays), `"switching"` when this window writes its
   * tabs (`onFlush`) and then reloads on it. `not-a-workspace` when `path` is not one. */
  switchWorkspace(path: string): Promise<"focused" | "switching">;
  /** Renames the folder of a workspace no window shows and returns its new path; every window's
   * switcher follows. `workspace-open` while a window shows it or is opening it. */
  renameWorkspace(path: string, name: string): Promise<string>;
  /** The memos directly in the workspace at `path`, for the question before trashing it. */
  workspaceMemoCount(path: string): Promise<number>;
  /** Moves a workspace no window shows to the macOS trash; its backups stay. `workspace-open`
   * while a window shows it or is opening it. */
  trashWorkspace(path: string): Promise<void>;

  /** The memo's earlier versions in this workspace's backups, newest first, only where the text
   * differs from the next older one (spec 「백업」 복원). */
  listVersions(id: string): Promise<Version[]>;
  readVersion(snapshot: string, file: string): Promise<Uint8Array>;
  /** Shows this workspace's backup folder in Finder. */
  revealBackups(): Promise<void>;
  /** Opens `url` with the system's own app for it — the browser, the mail app (spec 2026-11-14
   * md-preview 「링크」). `bad-request` for any scheme but `http`, `https` and `mailto`. */
  openLink(url: string): Promise<void>;

  /** Where this window is, for the session; `null` where there is no native window. */
  windowFrame(): Promise<WindowFrame | null>;
  /** The 「파일 열기」 dialog; empty when cancelled. */
  pickFiles(): Promise<string[]>;
  /** The window writes its tabs for flush round `id`: `unwritten` says what is only in memory
   * until it answers, and is left out once all of it is written. A round that runs out of time
   * on a window still writing asks first, as for a save that failed. */
  flushWriting(id: number, unwritten?: string): Promise<void>;
  /** Answers flush round `id`; `blocked` says what could not be written (the quit asks first).
   * `false` when the round was settled without this answer — its timeout ran out — and the window
   * is not going: a page that let go of its panes for it takes them back. */
  flushDone(id: number, blocked?: string): Promise<boolean>;
  closeWindow(): Promise<void>;
  extensionRegistry(): Promise<ExtensionRegistry>;
  /** A file inside an installed extension, by the path its manifest uses. */
  readExtensionFile(extensionId: string, path: string): Promise<Uint8Array>;
  /** `already-installed` when the id exists and `replace` is false. */
  installExtension(path: string, replace: boolean): Promise<ExtensionSummary>;
  removeExtension(id: string): Promise<void>;
  setExtensionEnabled(id: string, enabled: boolean): Promise<void>;
  settings(): Promise<Settings>;
  /** The workspace root in use and the one an unset `workspaceRoot` means. */
  workspaceRoots(): Promise<WorkspaceRoots>;
  /** Saves only the fields `patch` names, so two windows changing different fields keep both. */
  patchSettings(patch: SettingsPatch): Promise<void>;
  /** The app commands with their shortcuts as the saved settings make them. */
  shortcutTable(): Promise<ShortcutTable>;
  /** The global shortcuts as the saved settings make them, and whether macOS took them. */
  globalShortcutTable(): Promise<GlobalShortcutTable>;
  /** Takes the menu's shortcuts off while this window records one (`on`), and puts them back.
   * The app also puts them back once this window loses focus or closes. */
  suspendShortcuts(on: boolean): Promise<void>;
  /** Runs app command `id` as its menu item would in this window: the editor had a key the menu
   * has too, and the menu wins. */
  runMenuCommand(id: string): Promise<void>;
  /** The version running. */
  appVersion(): Promise<string>;
  /** Looks at where `tote` is installed, and changes nothing. */
  cliStatus(): Promise<CliStatus>;
  /** 「셸 명령 설치…」 without its message box, and how it stands then. */
  installCli(): Promise<CliStatus>;
  /** Where a bundled viewer page loads from. */
  viewerUrl(extensionId: string, entry: string): string;
  /** A URL only this view may use for the file; revoked with `revokeFileTokens(owner)`. */
  issueFileToken(source: FileSource, owner: string): Promise<string>;
  revokeFileTokens(owner: string): Promise<void>;
  /** A token URL for a file in the same folder as `source`, or null (spec 「뷰어 API」). */
  resolveRelative(source: FileSource, relative: string, owner: string): Promise<string | null>;
  /** Line count and page offsets of a file for the large text viewer. */
  scanText(source: FileSource): Promise<TextScan>;
  /** A page of matches from `fromLine`; a newer `requestId` from this window cancels older
   * ones. `bad-request` when the pattern is not a valid regex. */
  searchText(
    source: FileSource,
    query: TextQuery,
    fromLine: number,
    requestId: number,
  ): Promise<TextSearch>;
  /** Stops this window's running `searchText`, as a newer one would. */
  cancelTextSearch(): Promise<void>;
  /** Searches the workspace's memos (spec 「워크스페이스 검색」), each file's matches handed to
   * `onEvent` as they come, then `done`. Settles when the search ends, which in the app may be
   * before the last events arrive (they come on a channel, not with the answer): what a search
   * found is read from its events. A newer `requestId` from this window cancels older ones.
   * `bad-request` when the pattern is not a valid regex. */
  searchWorkspace(
    query: SearchQuery,
    requestId: number,
    onEvent: (event: SearchEvent) => void,
  ): Promise<void>;
  /** Stops this window's running workspace search, as a newer one would. */
  cancelWorkspaceSearch(): Promise<void>;
  /** The memo list's filter: the first match of each text memo holding any of `queries` (one text
   * in each normalization form), literally, case ignored. A newer `requestId` from this window, or
   * `cancelMemoFilter`, makes this one answer `null` — told apart from finding nothing. */
  findInMemos(queries: string[], requestId: number): Promise<ContentHit[] | null>;
  cancelMemoFilter(): Promise<void>;
  /** The update found in this run as it stands now (`current_update`), for the update button;
   * `null` before one is found. */
  currentUpdate(): Promise<UpdateOffer | null>;
  /** Downloads and installs `version`, the update this window asked about, telling `onProgress` how
   * far it is. Only ever after the person said so. The running app stays as it is until
   * `restartForUpdate`. `update-failed` says why it did not install and what to do, in
   * Korean; it can be tried again. `other-update`: the one found is another version by now, and
   * nothing was downloaded. `no-update`: it is offered no more, its channel having been left —
   * before the call, or while it was downloaded, when it is not installed. */
  installUpdate(version: string, onProgress: (progress: UpdateProgress) => void): Promise<void>;
  /** Writes every window, then starts the installed version. `busy` while another window closes,
   * switches or quits; `not-installed` when nothing was installed in this run. A restart the
   * person called off at the question about unsaved memos comes as `onRestartOff`. */
  restartForUpdate(): Promise<void>;
  /** The restart for the installed update is off: it starts with the next launch. Returns the
   * function that stops listening. */
  onRestartOff(handler: () => void): () => void;
  /** A timing mark for the performance measurement (tests/measure/perf.md); kept only when the
   * app runs with `TOTE_PERF=1`. Fire and forget. */
  perfMark(name: string): void;
  /** Whether marks are kept, and the workspace search a measurement run asks for once the window
   * is ready. */
  perfConfig(): Promise<PerfConfig>;
  /** The 「확장 설치」 dialog (.vsix / .zip); null when cancelled. */
  pickExtensionPackage(): Promise<string | null>;
  /** The folder dialog, opening at `start` when given. Without it the dialog starts where it was
   * last, from where a hidden folder such as `~/.tote` cannot be walked into. */
  pickFolder(start?: string): Promise<string | null>;
  /** Settings or the extension set changed somewhere (this window included). */
  onConfigChanged(handler: () => void): void;

  onMenu(handler: (id: string) => void): void;
  onFlush(handler: (id: number, goal: FlushGoal) => void): void;
  /** The close or switch this window wrote its tabs for is off (「취소」, the workspace could not
   * be opened, another window shows it): the window stays as it was. */
  onStay(handler: () => void): void;
  onPending(handler: () => void): void;
  /** Files dropped on the window from outside, with where they were let go in the page's CSS
   * pixels (absent when the drop says nowhere). */
  onFileDrop(handler: (paths: string[], at?: { x: number; y: number }) => void): void;
  /** Another app changed this window's workspace or one of its watched external files. */
  onOutsideChange(handler: (change: OutsideChange) => void): void;
  /** Another window changed the memo list of this window's workspace. */
  onMemosChanged(handler: () => void): void;
  /** Another window — or the hourly emptying — changed the trash of this window's workspace. */
  onTrashChanged(handler: () => void): void;
  /** Another window trashes a memo this window has open: save it, close its tab, then trash it
   * from here (`tote://trash-memo`). */
  onTrashRequest(handler: (id: string) => void): void;
  /** Another window moves a memo this window has open to the workspace at `workspace`: save it,
   * close its tab, then move it from here (`tote://move-memo`). */
  onMoveRequest(handler: (id: string, workspace: string) => void): void;
  /** Another window asked for a tab this window holds: show it. */
  onReveal(handler: (tab: TabRef) => void): void;
  /** Another window of this workspace let its tab go on this one (`tearOffTab`): its session entry
   * as JSON, and where it was let go in this window, in CSS pixels from the top-left corner. The
   * tab's place is this window's already. Resolves once the handler listens: the native side sends
   * the tab from the moment the page has started (`workspaceInfo`), and does not keep it. */
  onAdopt(handler: (tab: string, x: number, y: number) => void): Promise<void>;
  /** A workspace was made, a window came to show another workspace, or the order or the hidden
   * ones changed: the switcher lists them again. */
  onWorkspacesChanged(handler: () => void): void;
  /** Whether the window is in macOS full screen: once as the page starts, then at each change. */
  onFullscreen(handler: (fullscreen: boolean) => void): void;
}
