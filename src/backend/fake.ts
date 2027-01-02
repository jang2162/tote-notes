import { BINARY_PROBE_BYTES } from "../core/codec";
import { isImageName, MAX_IMAGE_BYTES } from "../core/images";
import { basename, splitName } from "../core/names";
import { parseSessionFile, type SessionTab } from "../core/session";
import { parseSidebarWidth, SIDEBAR_WIDTH } from "../core/sidebar-width";
import { scanBytes } from "../viewer/large-text";
import { isOpenableLink } from "../viewer/links";
import {
  globalShortcutTable,
  refusedGlobalShortcut,
  sanitizeGlobalShortcuts,
} from "./fake-global-shortcuts";
import { FakeHub, type HubEvent, type HubState } from "./fake-hub";
import fakeRegistry from "./fake-registry.json" with { type: "json" };
import {
  FAKE_FIXED_SHORTCUTS,
  FAKE_SHORTCUT_COMMANDS,
  gaveWay,
  refusedShortcut,
  resolveShortcuts,
  sameShortcutMaps,
  sanitizeShortcuts,
  withoutDefaults,
} from "./fake-shortcuts";
import {
  type CliStatus,
  BackendError,
  DEFAULT_EDITOR_SETTINGS,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  type Backend,
  type ExtensionProblem,
  type ExtensionRegistry,
  type ExtensionSummary,
  type ExternalInfo,
  type FileKind,
  type FileSource,
  type FileTarget,
  type FlushGoal,
  type ImportedImage,
  type MemoInfo,
  type MoveOutcome,
  type OutsideChange,
  type WindowStart,
  type PendingOpen,
  type MenuPoint,
  type PopupMenuItem,
  type ContentHit,
  type TabRef,
  type ThemeChoice,
  type ThemeInfo,
  type TrashedInfo,
  type TrashOutcome,
  type SearchEvent,
  type SearchMatch,
  type SearchQuery,
  type Settings,
  type WorkspaceRoots,
  type SettingsPatch,
  type GlobalShortcutTable,
  type ShortcutTable,
  type TextMatch,
  type TextQuery,
  type UpdateOffer,
  type UpdateProgress,
  type Version,
  type ViewerInfo,
  type WindowFrame,
  type WorkspaceInfo,
  type WorkspaceListItem,
} from "./types";

/** An in-memory `Backend` for the browser preview and the UI tests. It follows the Rust side's
 * rules where the UI depends on them — APFS-style name collisions, `autoTitle`, drafts that keep
 * their base — and keeps everything in one JSON blob, so reloading the page acts as a restart.
 * With a `FakeHub` (a page opened as `?window=ws-<n>`) the pages of a browser context are the
 * windows of one workspace and share the blob. */

export const FAKE_STORAGE_KEY = "tote-fake";
/** The label of the window the page stands for, without a hub. */
export const FAKE_LABEL = "ws-1";

const placeKey = (tab: TabRef) => (tab.kind === "memo" ? `memo:${tab.id}` : `external:${tab.path}`);

export interface FakeMemo {
  file: string;
  autoTitle: boolean;
  language?: string;
  /** Contents, base64. */
  data: string;
  modifiedMs: number;
  pinned?: boolean;
  /** When it was last on show (`memoViewed`), on the fake's clock. */
  viewedMs?: number;
  /** What `listMemos` gives as its preview; without it the fake makes a rough one (the lines
   * after the first, run together) — the rule itself is Rust's (`workspace::preview`). */
  preview?: string;
}

/** A memo in the trash: as it was, less when it was last on show, and when it went (on the
 * fake's clock). */
export type FakeTrashed = Omit<FakeMemo, "viewedMs"> & { deletedMs: number };

/** A workspace as a seed lists it. Seeds from before the order file leave out `order`, `hidden`
 * and `orderable`; `listWorkspaces` fills them in. */
export type FakeWorkspace = Omit<WorkspaceListItem, "order" | "hidden" | "orderable"> &
  Partial<Pick<WorkspaceListItem, "order" | "hidden" | "orderable">>;

/** A window on the screen: its label, its frame in screen points, and the path of the workspace it
 * shows when that is not this one's. */
export interface FakeDropTarget {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  workspace?: string;
}

export interface FakeData {
  workspace: WorkspaceInfo;
  memos: Record<string, FakeMemo>;
  /** The whole session file, version 1 or 2; this window is its first window. */
  session: string | null;
  /** External files by absolute path, base64. */
  files: Record<string, string>;
  drafts: Record<string, { base: string | null; data: string }>;
  pending: PendingOpen[];
  workspaces: FakeWorkspace[];
  /** What the next 「파일 열기」 dialog returns. */
  picks: string[];
  /** `workspaceRoots()`. */
  roots: WorkspaceRoots;
  /** Where each folder dialog was asked to open (`pickFolder`), `null` for nowhere. */
  folderStarts: (string | null)[];
  clock: number;
  /** How many times each window has saved this data, with a hub: what a window told of a change
   * waits for (`FakeHub.listen`). */
  saves?: Record<string, number>;
  /** `readMemo` calls per memo ID — lets tests check that a restore loads lazily. */
  reads: Record<string, number>;
  /** `writeMemo` calls that wrote, per memo ID — lets tests check that no save went out. */
  memoWrites: Record<string, number>;
  /** `writeWindowLayout` calls per window label — lets tests wait for a window's layout to land. */
  layoutWrites: Record<string, number>;
  flushed: { id: number; blocked?: string }[];
  /** What the page said it holds only in memory as it wrote its tabs for a round
   * (`flushWriting`), in order; `unwritten` is absent where it took that back. Absent until the
   * first. */
  flushWriting?: { id: number; unwritten?: string }[];
  windowClosed: boolean;
  settings: Settings;
  /** Extensions the fake "installed"; they contribute a row in the list, and the themes their
   * package names. */
  userExtensions: ExtensionSummary[];
  /** What `installExtension(path)` finds at a path: the manifest identity of the package, and the
   * themes it contributes (`path` inside the extension, its text in `extensionFiles`). */
  packages: Record<
    string,
    {
      name: string;
      publisher: string;
      version: string;
      displayName?: string;
      themes?: Omit<ThemeInfo, "extension">[];
    }
  >;
  /** `"<extension id>/<path>"` → file text. Missing entries are fetched from the dev server. */
  extensionFiles: Record<string, string>;
  /** Problems the fake registry reports besides the bundled ones' (none). Absent in old seeds. */
  problems?: ExtensionProblem[];
  /** Installs so far: each stamps its extension's `modified`, as a new folder would. */
  installs?: number;
  /** Viewers added to the bundled ones, each with the page that stands in for it — the UI tests
   * open file types through them that no bundled viewer opens yet. */
  extraViewers: { info: ViewerInfo; url: string }[];
  /** Owner → the names of the files issued to it and not yet revoked; tests check the
   * revocation. Names, not the data: URLs — a big file's would overflow sessionStorage. */
  tokens: Record<string, string[]>;
  /** Every `issueFileToken` call's source, in order, recorded before it is looked at: a test
   * checks that no viewer asked for a file, whatever the fake then makes of the source. Absent
   * until one is asked. */
  fileTokenRequests?: FileSource[];
  /** `cancelTextSearch` calls; the fake's searches finish at once, so tests count the asks. */
  textSearchCancelled: number;
  /** Workspace searches stopped before they finished — by a newer one or by
   * `cancelWorkspaceSearch` — so tests can count them. Absent in old seeds. */
  workspaceSearchCancelled?: number;
  /** Every `searchWorkspace` call, in order. Absent in old seeds. */
  workspaceSearchCalls?: { query: SearchQuery; requestId: number }[];
  /** How long a workspace search waits before each memo, so a test can start another meanwhile;
   * without it each memo waits a microtask. Absent in old seeds. */
  searchDelayMs?: number;
  /** A workspace search checks for a cancel before it takes a memo, not after the wait: a memo
   * taken just before a newer search came is still searched and sent, as the app's threads do
   * with the file in hand. Absent in old seeds. */
  searchFinishesTakenMemo?: boolean;
  /** `file` events a workspace search sent after a newer one or a cancel had stopped it. Absent
   * in old seeds. */
  workspaceSearchLateFiles?: number;
  /** How many `listMemos` calls from now fail with `io`. Absent in old seeds. */
  failListMemos?: number;
  /** `listMemos` calls so far. Absent in old seeds. */
  listMemosCalls?: number;
  /** How many `writeMemo` calls from now fail with `io`, as on a full disk. Absent in old seeds. */
  failWrites?: number;
  /** How many `setWorkspaceOrder` calls from now fail with `io`. Absent in old seeds. */
  failWorkspaceOrder?: number;
  /** Memo ID → its copies in the backups, in any order. `listVersions` lists them newest first and
   * folds a run of equal texts into one version. Absent in old seeds. */
  backups?: Record<string, { snapshot: string; file: string; text: string }[]>;
  /** `revealBackups` calls. Absent in old seeds. */
  revealed?: number;
  /** Every URL `openLink` was called with, taken ones and refused ones alike, in order. Absent in
   * old seeds. */
  openedLinks?: string[];
  /** External path → how many `watchExternal` calls are not yet undone. Absent in old seeds. */
  watched?: Record<string, number>;
  /** The place registry: `memo:<id>` or `external:<path>` → the label of the window holding the
   * tab. This page is window `FAKE_LABEL`; a test seeds another label for a tab open elsewhere.
   * Absent in old seeds. */
  places?: Record<string, string>;
  /** A tab another window lets go over this one the moment its page starts (`workspaceInfo`, where
   * the native side marks the page started): handed over once, its place already in `places`.
   * Absent in old seeds. */
  adoptOnStart?: { tab: string; x: number; y: number };
  /** The reveals `claimTabs` asked of other windows, in order. Absent in old seeds. */
  reveals?: { label: string; tab: TabRef }[];
  /** The tabs `tearOffTab` moved into new windows, in order, each with the screen point it was let
   * go at when it was dragged out. Absent in old seeds. */
  tornOff?: { tab: SessionTab; at?: { x: number; y: number } }[];
  /** The other windows on the screen, most recently focused first, as `tearOffTab` looks for one
   * under the point a tab is let go at. Absent in old seeds. */
  dropTargets?: FakeDropTarget[];
  /** What a pop-up menu returns: the id of the item to pick, or null for none. */
  popupMenuPick?: string | null;
  /** Workspaces a switch fails to open once this window has written its tabs, as
   * `Workspace::open` failing in `prepare_switch`: the window stays and says so. Absent in old
   * seeds. */
  unopenable?: string[];
  /** Every `findInMemos` call, in order. Absent in old seeds. */
  memoFilterCalls?: { queries: string[]; requestId: number }[];
  /** How many `findInMemos` calls have answered. Absent in old seeds. */
  memoFilterAnswers?: number;
  /** `findInMemos` answers wait for `releaseMemoFilters`. */
  holdMemoFilter?: boolean;
  /** The memo of every `memoViewed` call, in order. Absent in old seeds. */
  memoViewedCalls?: string[];
  /** The items of every pop-up menu shown, in order. Absent in old seeds. */
  popupMenus?: PopupMenuItem[][];
  /** Where each of `popupMenus` was asked to show, null for the pointer. Absent in old seeds. */
  popupMenuAts?: (MenuPoint | null)[];
  /** The windows, with a hub (`FakeHub`). Absent without one. */
  hub?: HubState;
  /** The workspace's trash by memo ID (`.trash` on the native side). Absent in old seeds. */
  trash?: Record<string, FakeTrashed>;
  /** The windows `trashMemo` asked to save, close and trash a memo they held, in order. Absent
   * until one is asked. */
  trashRequests?: { label: string; id: string }[];
  /** The windows `moveMemoTo` asked to save, close and move a memo they held, in order. Absent
   * until one is asked. */
  moveRequests?: { label: string; id: string; workspace: string }[];
  /** Every `duplicateMemo` call, in order: whether it brought the tab's text. Absent until one. */
  duplicateCalls?: { id: string; withText: boolean }[];
  /** Every `saveImage` and `importImage` call, in order: the name asked for, the path dropped.
   * Recorded before the call is looked at. Absent until one. */
  imageCalls?: ({ save: string } | { import: string })[];
  /** The paths `revealInFinder` showed and `copyFilePath` put on the clipboard, in order. Absent
   * until one. */
  revealedFiles?: string[];
  copiedPaths?: string[];
  /** The workspaces `trashWorkspace` moved to the macOS trash, by path. Absent until one. */
  trashedWorkspaces?: string[];
  /** The workspaces other than `workspace`, by path, each as `workspace`, `memos` and `session`
   * hold the current one: `switchWorkspace` trades the current one for one of these. Absent in old
   * seeds. */
  otherWorkspaces?: Record<
    string,
    {
      workspace: WorkspaceInfo;
      memos: Record<string, FakeMemo>;
      session: string | null;
      trash?: Record<string, FakeTrashed>;
    }
  >;
  /** The workspace whose window `switchWorkspace` brought forward last, by path. */
  focusedWorkspace?: string;
  /** Whether `suspendShortcuts` has the menu's shortcuts off. Absent until it is first called. */
  shortcutsSuspended?: boolean;
  /** Every `suspendShortcuts` call, in order. Absent until it is first called. */
  suspendShortcutCalls?: boolean[];
  /** The app commands `runMenuCommand` ran, in order. Absent until it is first called. */
  menuCommandRuns?: string[];
  /** The version running; 1.0.0 when absent. */
  version?: string;
  /** What `cliStatus` finds; nothing installed when absent. */
  cli?: CliStatus;
  /** Why `installCli` does not go through, in the system's words. */
  cliFails?: string;
  /** How often `installCli` ran. Absent until it is first called. */
  cliInstalls?: number;
  /** Keys macOS will not register as a global shortcut, as when another app holds them. */
  refusedGlobalKeys?: string[];
  /** The window's title bar is overlaid, as on macOS. Absent in old seeds. */
  macTitlebar?: boolean;
  /** The window is in macOS full screen (`fullscreen` changes it). Absent in old seeds. */
  fullscreen?: boolean;
  /** `startWindowDrag` and `toggleWindowZoom` calls. Absent in old seeds. */
  windowDrags?: number;
  windowZooms?: number;
  /** Timing marks are kept, as with `TOTE_PERF=1`; they go into `marks`. Absent in old seeds. */
  perf?: boolean;
  marks?: string[];
  /** What the update dialog asked of the native side. `memosAtRestart`: every memo's text as the
   * restart happened, after its round was answered — what the restart's round wrote. Absent until
   * an update is installed or restarted for. */
  update?: {
    installCalls: number;
    restartCalls: number;
    restarted: boolean;
    memosAtRestart: Record<string, string> | null;
  };
}

export interface FakeStorage {
  load(): string | null;
  save(text: string): void;
  /** Other pages write it too: it is read again before use. */
  shared?: boolean;
}

export function memoryStorage(initial: string | null = null): FakeStorage {
  let text = initial;
  return {
    load: () => text,
    save: (next) => {
      text = next;
    },
  };
}

/** As Rust's `persist::read_text` refuses a file that is not text, by its first bytes. */
function textOnly(bytes: Uint8Array, name: string): Uint8Array {
  if (bytes.subarray(0, BINARY_PROBE_BYTES).includes(0)) {
    throw new BackendError("not-text", `${name}: not text`);
  }
  return bytes;
}

export function defaultFakeData(): FakeData {
  return {
    workspace: {
      id: "workspace-1",
      name: "메모",
      title: "메모",
      path: "/fake/메모",
      deviceId: "device-1",
    },
    memos: {},
    session: null,
    files: {},
    drafts: {},
    pending: [],
    workspaces: [{ name: "메모", path: "/fake/메모", open: true, windows: 1, missing: false }],
    picks: [],
    roots: { current: "/fake", default: "/fake", defaultShown: "~/.tote" },
    folderStarts: [],
    clock: 1000,
    reads: {},
    memoWrites: {},
    layoutWrites: {},
    flushed: [],
    windowClosed: false,
    settings: {
      workspaceRoot: null,
      theme: { mode: "auto" },
      extensions: { disabled: [], precedence: "user" },
      editor: { ...DEFAULT_EDITOR_SETTINGS },
      updates: { autoCheck: true, channel: "stable" },
      sidebar: { preview: true, sort: "modified-desc" },
      trash: { retentionDays: 60 },
      tray: { visible: false },
    },
    userExtensions: [],
    packages: {},
    extensionFiles: {},
    extraViewers: [],
    tokens: {},
    textSearchCancelled: 0,
  };
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function fromBase64(data: string): Uint8Array {
  return Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
}

/** Seed helpers for tests. */
export function fakeFile(contents: string | Uint8Array): string {
  return toBase64(typeof contents === "string" ? new TextEncoder().encode(contents) : contents);
}

/** A stand-in for Rust's preview rule: the text after the first line, its spaces folded. */
/** A mode, or a theme by extension and label: what Rust's `ThemeChoice` takes. */
function isThemeChoice(value: unknown): value is ThemeChoice {
  if (value === "auto" || value === "light" || value === "dark") return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return typeof ref.extension === "string" && typeof ref.label === "string";
}

function roughPreview(data: string): string {
  const text = new TextDecoder().decode(fromBase64(data));
  return text.split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim().slice(0, 100);
}

export function fakeMemo(
  file: string,
  contents: string,
  options: { autoTitle?: boolean; modifiedMs?: number } = {},
): FakeMemo {
  return {
    file,
    autoTitle: options.autoTitle ?? false,
    data: fakeFile(contents),
    modifiedMs: options.modifiedMs ?? 1,
  };
}

// Mirrors kind_for in src-tauri/src/workspace/memo.rs.
const KINDS: Record<string, FileKind> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  heic: "image",
  bmp: "image",
  tif: "image",
  tiff: "image",
  avif: "image",
  mp4: "video",
  mov: "video",
  m4v: "video",
  webm: "video",
  mp3: "audio",
  m4a: "audio",
  wav: "audio",
  aac: "audio",
  flac: "audio",
  ogg: "audio",
  aiff: "audio",
  pdf: "document",
};
const kindOf = (name: string): FileKind => KINDS[splitName(name).ext.toLowerCase()] ?? "text";
/** APFS treats names equal after composition and case folding as one name. */
const sameName = (a: string, b: string) =>
  a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
/** Mirrors `is_valid_file_name` in src-tauri/src/workspace/names.rs. */
const validName = (name: string) =>
  name !== "" &&
  new TextEncoder().encode(name).length <= 255 &&
  name.trim() === name &&
  !name.startsWith(".") &&
  !/[/\\:*?"<>|]|\p{Cc}/u.test(name);
// What the tote-file scheme sends as Content-Type (`content_type` in src-tauri/src/files/range.rs,
// the part the media viewer plays); the fake hands the bytes over as data: URLs.
const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
};
const dataUrl = (name: string, data: string) =>
  `data:${MIME[splitName(name).ext.toLowerCase()] ?? "application/octet-stream"};base64,${data}`;

const decode = (data: string) => new TextDecoder().decode(fromBase64(data));

/** `query` as a JS regex, `bad-request` when it is not one. */
function searchPattern(query: TextQuery, flags: string): RegExp {
  try {
    return new RegExp(
      query.regex ? query.query : query.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      query.caseSensitive ? flags : `${flags}i`,
    );
  } catch (error) {
    throw new BackendError("bad-request", String(error));
  }
}

/** `FLUSH_TIMEOUT` in src-tauri/src/app/lifecycle.rs. */
const FLUSH_TIMEOUT_MS = 3000;

// The limits of src-tauri/src/search/mod.rs.
const SEARCH_MAX_FILE_BYTES = 5 * 1024 * 1024;
const SEARCH_MAX_MATCHES = 2000;
const SEARCH_MAX_MATCHES_PER_FILE = 200;

export class FakeBackend implements Backend {
  private current: FakeData;
  /** The stored text `current` was read from or saved as: shared storage is read again only when
   * another page has changed it. */
  private stored: string | null;
  /** The base of each opened external file, held in memory like the Rust side does. */
  private bases: Record<string, string | null> = {};
  /** Memo ID → what the editor holds of it (base64): what was last read or written through this
   * backend, as `Held` in src-tauri/src/workspace/ops.rs. A test plays another app by changing
   * `data.memos[id].data` itself — and the watcher by calling `outside`, or not yet. */
  private held: Record<string, string> = {};
  /** The number of the workspace search allowed to go on; 0 for none. */
  private liveWorkspaceSearch = 0;
  private liveMemoFilter = 0;
  private readonly heldMemoFilters: (() => void)[] = [];
  private readonly handlers = {
    menu: [] as ((id: string) => void)[],
    flush: [] as ((id: number, goal: FlushGoal) => void)[],
    stay: [] as (() => void)[],
    pending: [] as (() => void)[],
    drop: [] as ((paths: string[], at?: { x: number; y: number }) => void)[],
    config: [] as (() => void)[],
    outside: [] as ((change: OutsideChange) => void)[],
    memos: [] as (() => void)[],
    trash: [] as (() => void)[],
    trashRequest: [] as ((id: string) => void)[],
    moveRequest: [] as ((id: string, workspace: string) => void)[],
    reveal: [] as ((tab: TabRef) => void)[],
    adopt: [] as ((tab: string, x: number, y: number) => void)[],
    workspaces: [] as (() => void)[],
    restartOff: [] as (() => void)[],
    fullscreen: [] as ((fullscreen: boolean) => void)[],
  };
  /** What the next `installUpdate` and `restartForUpdate` do instead of succeeding (tests). */
  private nextInstallFails: string | null = null;
  private nextRestart: "refused" | "busy" | null = null;
  /** Holds `installUpdate` halfway until `releaseInstall`. */
  private installGate: { promise: Promise<void>; release: () => void } | null = null;
  /** An update was installed in this page's run, as `Updates::installed` keeps it. */
  private updateInstalled = false;
  /** The update found last, as `Updates` keeps it for `currentUpdate`. */
  private foundUpdate: Omit<UpdateOffer, "status"> | null = null;
  /** An install is running — this window's, or another's (`installElsewhere`). */
  private installing = false;
  private installingElsewhere = false;
  /** The channel was changed during this window's install, as `Updates` has it. */
  private leftBehind = false;
  /** The fake's own flush rounds (`switchWorkspace`), waiting on this window's answer. */
  private readonly flushWaiters = new Map<number, (blocked: string | undefined) => void>();
  private flushRounds = 0;
  /** What the page said it still holds as it writes for one of the fake's own rounds
   * (`flushWriting`), by round. */
  private readonly flushUnwritten = new Map<number, string>();
  /** The fake's own rounds that ran out of time: a late answer is told its round is over and the
   * window stays (`flushDone`). */
  private readonly flushExpired = new Set<number>();
  /** The window the page stands for. */
  private readonly label: string;
  /** Set as a switch reloads the page, as the native side marks the window (`page_started` in
   * src-tauri/src/app/mod.rs): the old page's last writes — its blur, its timers — must not land in
   * the workspace it is leaving for. */
  private switching = false;
  /** Runs once as the next window layout is written while a switch's flush round is open — the
   * round's last write — so a test can type while the round writes the tabs. A write of the
   * session's own timer before the round does not use it up. */
  whileWritingLayout: (() => void) | null = null;
  /** The switch's flush round is waiting for this window's answer (`flushThisWindow`). */
  private roundOpen = false;
  /** Set from the switch's flush round until the window stays or reloads (`switching` from there):
   * the native side hands no tab out of a window whose round is open or that is in a switch
   * (`gives_no_tabs` in src-tauri/src/app/mod.rs). A switch in hub mode keeps the page, so nothing
   * refuses a tab after it answers "switching" — Rust refuses until the new page starts. */
  private inSwitch = false;
  /** How long a switch waits after this window's answer before it swaps the workspace and reloads
   * the page: the gap between the round's answer and `switch_window` on the native side, where
   * writes are still taken. */
  switchDelayMs = 0;
  /** Set by a test to hold the next switch at the same place as `switchDelayMs` until it resolves
   * the promise. */
  switchGate: Promise<void> | null = null;
  /** Set by a test to hold the next `tearOffTab` until it resolves the promise. */
  tearOffGate: Promise<void> | null = null;
  /** Set by a test: the window is in a close round, whose tabs it still writes but gives to no one. */
  tearOffBusy = false;
  /** Set by a test to answer `flushDone` as the native side does for a round its timeout already
   * settled while the window stays: the page takes its panes back. */
  staleFlush = false;

  constructor(
    private readonly storage: FakeStorage = memoryStorage(),
    private readonly hub: FakeHub | null = null,
  ) {
    this.stored = storage.load();
    this.current = this.stored ? (JSON.parse(this.stored) as FakeData) : defaultFakeData();
    this.label = hub?.label ?? FAKE_LABEL;
    if (!hub) return;
    hub.register(this.data);
    this.commit();
    hub.listen(
      () => this.data,
      (event) => this.heard(event),
    );
  }

  static fromSessionStorage(): FakeBackend {
    return new FakeBackend({
      load: () => sessionStorage.getItem(FAKE_STORAGE_KEY),
      save: (text) => sessionStorage.setItem(FAKE_STORAGE_KEY, text),
    });
  }

  /** The page of window `label` among the pages sharing `localStorage`. */
  static fromHub(label: string): FakeBackend {
    const storage: FakeStorage = {
      load: () => localStorage.getItem(FAKE_STORAGE_KEY),
      save: (text) => localStorage.setItem(FAKE_STORAGE_KEY, text),
      shared: true,
    };
    return new FakeBackend(storage, new FakeHub(label));
  }

  get data(): FakeData {
    if (this.storage.shared) {
      const text = this.storage.load();
      if (text !== null && text !== this.stored) {
        this.current = JSON.parse(text) as FakeData;
        this.stored = text;
      }
    }
    return this.current;
  }

  // What tests do as the native side.

  menu(id: string): void {
    // ⌥⌘N is the native side's own: it opens the window.
    if (id === "new-window" && this.hub) {
      this.hub.open(this.hub.openFresh(this.data));
      this.commit();
      return;
    }
    for (const handler of this.handlers.menu) handler(id);
  }
  /** What the native side does once this window is gone (with a hub). */
  closed(): void {
    this.hub?.closed(this.data);
    this.commit();
  }
  /** What the native side does as the app quits (with a hub): every window's layout stays. */
  quit(): void {
    this.hub?.quit(this.data);
    this.commit();
  }
  config(): void {
    for (const handler of this.handlers.config) handler();
  }
  requestFlush(id: number, goal: FlushGoal = "quit"): void {
    for (const handler of this.handlers.flush) handler(id, goal);
  }
  /** The window goes into macOS full screen or comes out of it. */
  fullscreen(on: boolean): void {
    this.data.fullscreen = on;
    this.commit();
    for (const handler of this.handlers.fullscreen) handler(on);
  }
  /** The close or switch this window wrote its tabs for is off, as `tote://stay` tells it. */
  stay(): void {
    for (const handler of this.handlers.stay) handler();
  }
  poke(): void {
    for (const handler of this.handlers.pending) handler();
  }
  /** A newer release found by the check at launch: the button only, as `AppCore::announce_update`
   * puts it up in every window. */
  announceUpdate(offer: Omit<UpdateOffer, "status">): void {
    const kept = this.keepUpdate(offer);
    this.data.pending.push({ kind: "updateFound", version: kept.version });
    this.commit();
    this.poke();
  }
  /** A newer release found by the menu's check in this window: the button, and the question
   * (`AppCore::offer_update`) with the status `Updates::found` gives it. */
  offerUpdate(offer: Omit<UpdateOffer, "status">): void {
    const kept = this.keepUpdate(offer);
    this.data.pending.push(
      { kind: "updateFound", version: kept.version },
      { kind: "update", ...kept, status: this.updateStatus() },
    );
    this.commit();
    this.poke();
  }
  /** As `Updates::found`: one being installed, or installed, stays over a newer find. */
  private keepUpdate(offer: Omit<UpdateOffer, "status">): Omit<UpdateOffer, "status"> {
    if (!this.foundUpdate || this.updateStatus() === "available") this.foundUpdate = offer;
    return this.foundUpdate;
  }
  /** As `update::channel_changed`: what was found is taken back — at the end of its download, if
   * it is on its way in — unless it is installed. */
  private leaveChannel(): void {
    this.leftBehind = this.installing;
    if (this.foundUpdate && this.updateStatus() === "available") this.withdrawUpdate();
  }
  /** As `update::withdraw_and_check`. What the new channel has, a test announces. */
  private withdrawUpdate(): void {
    this.foundUpdate = null;
    this.data.pending = this.data.pending.filter(
      ({ kind }) => kind !== "update" && kind !== "updateFound",
    );
    this.data.pending.push({ kind: "updateGone" });
    this.poke();
  }
  private updateStatus(): UpdateOffer["status"] {
    return this.installing || this.installingElsewhere
      ? "installing"
      : this.updateInstalled
        ? "installed"
        : "available";
  }
  /** Another window is downloading the update: offers say so, and an install here is refused. */
  installElsewhere(): void {
    this.installingElsewhere = true;
  }
  /** The next install fails with `message`, as one run from a read-only folder does. */
  failNextInstall(message: string): void {
    this.nextInstallFails = message;
  }
  /** The next install stops halfway, at 50%, until `releaseInstall`. */
  holdInstall(): void {
    let release = () => {};
    const promise = new Promise<void>((resolve) => (release = resolve));
    this.installGate = { promise, release };
  }
  releaseInstall(): void {
    this.installGate?.release();
    this.installGate = null;
  }
  /** The next restart's round ends in 「취소」 to the question about unsaved memos. */
  refuseNextRestart(): void {
    this.nextRestart = "refused";
  }
  /** The next restart is refused: another window is closing, switching or quitting. */
  busyNextRestart(): void {
    this.nextRestart = "busy";
  }
  /** 빠른 메모 — its global shortcut or the menu bar icon's item — as the native side leaves it
   * for the window focused last (`quick_note::run`). */
  quickNote(): void {
    this.data.pending.push({ kind: "newMemo" });
    this.commit();
    this.poke();
  }
  /** A `tote` request that failed, as the native side queues it for this window. */
  notice(message: string): void {
    this.data.pending.push({ kind: "notice", message });
    this.commit();
    this.poke();
  }
  /** Another app changed something, as the watcher reports it. The test changes `data` first. */
  outside(change: OutsideChange): void {
    for (const handler of this.handlers.outside) handler(change);
  }
  /** Another window changed the memo list, as the native side tells this one. The test changes
   * `data` first. */
  memosChanged(): void {
    for (const handler of this.handlers.memos) handler();
  }
  /** Another window changed the trash, or the hourly emptying did, as the native side tells this
   * one. The test changes `data` first. */
  trashChanged(): void {
    for (const handler of this.handlers.trash) handler();
  }
  /** Another window trashes a memo this one holds (`tote://trash-memo`). */
  trashRequest(id: string): void {
    for (const handler of this.handlers.trashRequest) handler(id);
  }
  /** Another window moves a memo this one holds to another workspace (`tote://move-memo`). */
  moveRequest(id: string, workspace: string): void {
    for (const handler of this.handlers.moveRequest) handler(id, workspace);
  }
  /** Another window asked for a tab this one holds. */
  reveal(tab: TabRef): void {
    for (const handler of this.handlers.reveal) handler(tab);
  }
  /** Another window of this workspace let `tab` (its session entry as JSON) go over this one at
   * (`x`, `y`), the place already this window's (`FakeHub.moveTo`). */
  adopt(tab: string, x: number, y: number): void {
    for (const handler of this.handlers.adopt) handler(tab, x, y);
  }
  /** A workspace was made, a window came to show another one, or the order or the hidden ones
   * changed (`onWorkspacesChanged`). */
  workspacesChanged(): void {
    for (const handler of this.handlers.workspaces) handler();
  }
  /** Another window's page told this one what the native side would. */
  private heard(event: HubEvent): void {
    if (event.type === "flush") this.requestFlush(event.id, event.goal);
    else if (event.type === "memos") this.memosChanged();
    else if (event.type === "trash") this.trashChanged();
    else if (event.type === "trash-memo") this.trashRequest(event.id);
    else if (event.type === "move-memo") this.moveRequest(event.id, event.workspace);
    else if (event.type === "reveal") this.reveal(event.tab);
    else if (event.type === "adopt") this.adopt(event.tab, event.x, event.y);
    else if (event.type === "workspaces") this.workspacesChanged();
    else if (event.type === "config") this.config();
  }
  /** Settings or the extension set changed: every window hears it, as `broadcast_config` tells
   * them all. */
  private configTouched(): void {
    this.config();
    this.hub?.send(this.hub.siblings(this.data), { type: "config" });
  }
  /** The memo list changed: the other windows read it again, as the native side tells them. */
  private memosTouched(): void {
    this.hub?.send(this.hub.siblings(this.data), { type: "memos" });
  }
  /** The trash changed: the other windows read it again, as `trash_changed` tells them. */
  private trashTouched(): void {
    this.hub?.send(this.hub.siblings(this.data), { type: "trash" });
  }
  /** A trashed memo's text, or null. */
  trashedText(id: string): string | null {
    const item = this.data.trash?.[id];
    return item ? decode(item.data) : null;
  }
  /** Files dropped from outside, let go at `at` (the page's CSS pixels) when given. */
  dropFiles(paths: string[], at?: { x: number; y: number }): void {
    for (const handler of this.handlers.drop) handler(paths, at);
  }
  memoText(id: string): string | null {
    const memo = this.data.memos[id];
    return memo ? decode(memo.data) : null;
  }
  memoTextByFile(file: string): string | null {
    const memo = Object.values(this.data.memos).find((m) => m.file === file);
    return memo ? decode(memo.data) : null;
  }
  fileText(path: string): string | null {
    const data = this.data.files[path];
    return data === undefined ? null : decode(data);
  }

  // Backend.

  async workspaceInfo() {
    const adopt = this.data.adoptOnStart;
    if (adopt) {
      delete this.data.adoptOnStart;
      this.commit();
      this.adopt(adopt.tab, adopt.x, adopt.y);
    }
    return this.data.workspace;
  }

  async listMemos() {
    this.data.listMemosCalls = (this.data.listMemosCalls ?? 0) + 1;
    this.commit();
    if (this.data.failListMemos) {
      this.data.failListMemos -= 1;
      this.commit();
      throw new BackendError("io", "the workspace could not be read");
    }
    return Object.entries(this.data.memos)
      .map(([id, memo]) => this.info(id, memo))
      .sort(
        (a, b) => b.modifiedMs - a.modifiedMs || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0),
      );
  }

  async createMemo() {
    this.refuseWhileSwitching();
    return this.add(this.freeName("untitled", "md"), true, new Uint8Array());
  }

  async readMemo(id: string) {
    const memo = this.memo(id);
    this.data.reads[id] = (this.data.reads[id] ?? 0) + 1;
    this.commit();
    const bytes = textOnly(fromBase64(memo.data), memo.file);
    this.held[id] = memo.data;
    return bytes;
  }

  /** As `write_memo`: refused when the memo holds neither what the editor holds nor `bytes`. */
  async writeMemo(id: string, bytes: Uint8Array, overwrite = false) {
    this.refuseWhileSwitching();
    const data = toBase64(bytes);
    const known = this.data.memos[id];
    // Looked at before the write is tried, so a refused save is not a failed one.
    if (known && !overwrite && known.data !== this.held[id] && known.data !== data)
      throw new BackendError("conflict", "the file was changed by another app");
    // As `overwrite_memo`: the memo as it is now is held, whether or not the write goes through.
    if (known && overwrite) this.held[id] = known.data;
    if (this.data.failWrites) {
      this.data.failWrites -= 1;
      this.commit();
      throw new BackendError("io", "no space left on device");
    }
    const memo = this.memo(id);
    memo.data = data;
    this.held[id] = data;
    memo.modifiedMs = this.tick();
    // Data stored by a dev page before the count existed has no record of it.
    const memoWrites = (this.data.memoWrites ??= {});
    memoWrites[id] = (memoWrites[id] ?? 0) + 1;
    this.commit();
    this.memosTouched();
    return this.info(id, memo);
  }

  async retitleMemo(id: string, stem: string) {
    this.refuseWhileSwitching();
    const memo = this.memo(id);
    if (memo.autoTitle) {
      const { ext } = splitName(memo.file);
      if (!validName(ext ? `${stem}.${ext}` : stem)) throw new BackendError("invalid-name", stem);
      memo.file = this.freeName(stem, ext, id);
      this.commit();
      this.memosTouched();
    }
    return this.info(id, memo);
  }

  async renameMemo(id: string, name: string) {
    this.refuseWhileSwitching();
    const memo = this.memo(id);
    const file = name.trim();
    if (!validName(file)) throw new BackendError("invalid-name", file);
    if (
      Object.entries(this.data.memos).some(([other, m]) => other !== id && sameName(m.file, file))
    ) {
      throw new BackendError("already-exists", file);
    }
    if (splitName(memo.file).ext.toLowerCase() !== splitName(file).ext.toLowerCase())
      delete memo.language;
    memo.file = file;
    memo.autoTitle = false;
    this.commit();
    this.memosTouched();
    return this.info(id, memo);
  }

  async memoViewed(id: string) {
    const memo = this.memo(id);
    memo.viewedMs = this.tick();
    (this.data.memoViewedCalls ??= []).push(id);
    this.commit();
    this.memosTouched();
    return this.info(id, memo);
  }

  async setMemoPinned(id: string, pinned: boolean) {
    this.refuseWhileSwitching();
    const memo = this.memo(id);
    if (pinned) memo.pinned = true;
    else delete memo.pinned;
    this.commit();
    this.memosTouched();
    return this.info(id, memo);
  }

  async setMemoLanguage(id: string, language: string, ext: string, detected = false) {
    this.refuseWhileSwitching();
    const memo = this.memo(id);
    // As `set_language`: a detected language leaves a name the person chose.
    if (detected && !memo.autoTitle) return this.info(id, memo);
    const { stem, ext: current } = splitName(memo.file);
    if (current.toLowerCase() !== ext.toLowerCase()) {
      if (!validName(`${stem}.${ext}`)) throw new BackendError("invalid-name", ext);
      memo.file = this.freeName(stem, ext, id);
    }
    memo.language = language;
    this.commit();
    this.memosTouched();
    return this.info(id, memo);
  }

  /** As `delete_memo`: only a blank memo goes. */
  async deleteMemo(id: string) {
    this.refuseWhileSwitching();
    if (/\S/.test(decode(this.memo(id).data))) return false;
    delete this.data.memos[id];
    delete this.held[id];
    this.commit();
    this.memosTouched();
    return true;
  }

  /** As the `trash_memo` command: a memo another window holds stays, and that window is asked;
   * otherwise it goes to the trash, its place let go. */
  async trashMemo(id: string): Promise<TrashOutcome> {
    this.refuseWhileSwitching();
    const memo = this.memo(id);
    const places = (this.data.places ??= {});
    const key = placeKey({ kind: "memo", id });
    const owner = places[key];
    if (owner !== undefined && owner !== this.label) {
      (this.data.trashRequests ??= []).push({ label: owner, id });
      this.commit();
      this.hub?.trashRequest(owner, id);
      return { kind: "elsewhere" };
    }
    delete places[key];
    const { viewedMs: _viewed, ...kept } = memo;
    const trash = (this.data.trash ??= {});
    trash[id] = { ...kept, deletedMs: this.tick() };
    delete this.data.memos[id];
    this.commit();
    this.memosTouched();
    this.trashTouched();
    return { kind: "trashed", item: this.trashedInfo(id, trash[id]) };
  }

  async listTrash() {
    return Object.entries(this.data.trash ?? {})
      .map(([id, item]) => this.trashedInfo(id, item))
      .sort((a, b) => b.deletedMs - a.deletedMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async readTrashed(id: string) {
    const item = this.trashed(id);
    return textOnly(fromBase64(item.data), item.file);
  }

  /** As `restore_memo`: the same ID, pin and language, under `free_name` when its name is taken. */
  async restoreMemo(id: string) {
    this.refuseWhileSwitching();
    const item = this.trashed(id);
    if (this.data.memos[id]) throw new BackendError("already-exists", id);
    const { deletedMs: _deleted, ...memo } = item;
    const { stem, ext } = splitName(item.file);
    this.data.memos[id] = { ...memo, file: this.freeName(stem, ext) };
    this.held[id] = memo.data;
    delete this.data.trash![id];
    this.commit();
    this.memosTouched();
    this.trashTouched();
    return this.info(id, this.data.memos[id]);
  }

  async purgeTrashed(id: string) {
    this.refuseWhileSwitching();
    this.trashed(id);
    delete this.data.trash![id];
    this.commit();
    this.trashTouched();
  }

  async emptyTrash() {
    this.refuseWhileSwitching();
    const count = Object.keys(this.data.trash ?? {}).length;
    this.data.trash = {};
    this.commit();
    this.trashTouched();
    return count;
  }

  async importMemo(fileName: string, bytes: Uint8Array) {
    this.refuseWhileSwitching();
    if (!validName(fileName)) throw new BackendError("invalid-name", fileName);
    const { stem, ext } = splitName(fileName);
    return this.add(this.freeName(stem, ext), false, bytes);
  }

  async importFile(path: string) {
    const data = this.data.files[path];
    if (data === undefined) throw new BackendError("not-found", path);
    return this.importMemo(basename(path), fromBase64(data));
  }

  /** As `Workspace::save_image`: one plain image name, at most 20MB, the next free name. */
  async saveImage(fileName: string, bytes: Uint8Array) {
    (this.data.imageCalls ??= []).push({ save: fileName });
    this.commit();
    this.refuseWhileSwitching();
    if (!validName(fileName) || !isImageName(fileName))
      throw new BackendError("invalid-name", fileName);
    if (bytes.length > MAX_IMAGE_BYTES) throw new BackendError("too-large", fileName);
    const { stem, ext } = splitName(fileName);
    return this.add(this.freeName(stem, ext), false, bytes);
  }

  /** As `Workspace::import_image`: a file of `files` copied in by `saveImage`'s rules, or one
   * directly in the workspace's folder linked as it is. */
  async importImage(path: string): Promise<ImportedImage> {
    (this.data.imageCalls ??= []).push({ import: path });
    this.commit();
    this.refuseWhileSwitching();
    const name = basename(path);
    if (!validName(name) || !isImageName(name)) throw new BackendError("invalid-name", name);
    if (path === `${this.data.workspace.path}/${name}`) {
      const memo = Object.values(this.data.memos).find((m) => m.file === name);
      if (memo) return { file: memo.file };
    }
    const data = this.data.files[path];
    if (data === undefined) throw new BackendError("not-found", path);
    const bytes = fromBase64(data);
    if (bytes.length > MAX_IMAGE_BYTES) throw new BackendError("too-large", name);
    const { stem, ext } = splitName(name);
    const memo = this.add(this.freeName(stem, ext), false, bytes);
    return { file: memo.file, memo };
  }

  /** As `Workspace::duplicate_memo`: the next free name, a new ID, its language, not its pin. */
  async duplicateMemo(id: string, bytes?: Uint8Array) {
    this.refuseWhileSwitching();
    const memo = this.memo(id);
    (this.data.duplicateCalls ??= []).push({ id, withText: bytes !== undefined });
    const { stem, ext } = splitName(memo.file);
    const copy = this.add(this.freeName(stem, ext), false, bytes ?? fromBase64(memo.data));
    if (!memo.language) return copy;
    this.data.memos[copy.id].language = memo.language;
    this.commit();
    return this.info(copy.id, this.data.memos[copy.id]);
  }

  /** As the `move_memo_to` command: a memo another window holds stays and that window is asked;
   * otherwise it goes into the other workspace's memos under a new ID and the next free name
   * there, with its automatic titles, language and pin. */
  async moveMemoTo(id: string, workspace: string): Promise<MoveOutcome> {
    this.refuseWhileSwitching();
    const memo = this.memo(id);
    const other = this.data.otherWorkspaces?.[workspace];
    if (!other || workspace === this.data.workspace.path)
      throw new BackendError("not-a-workspace", `${workspace} is not another tote workspace`);
    const places = (this.data.places ??= {});
    const key = placeKey({ kind: "memo", id });
    const owner = places[key];
    if (owner !== undefined && owner !== this.label) {
      (this.data.moveRequests ??= []).push({ label: owner, id, workspace });
      this.commit();
      this.hub?.send([owner], { type: "move-memo", id, workspace });
      return { kind: "elsewhere" };
    }
    delete places[key];
    const { stem, ext } = splitName(memo.file);
    const join = (s: string) => (ext ? `${s}.${ext}` : s);
    const taken = (name: string) =>
      Object.values(other.memos).some((each) => sameName(each.file, name));
    let file = join(stem);
    for (let n = 2; taken(file); n++) file = join(`${stem} ${n}`);
    const { viewedMs: _viewed, ...kept } = memo;
    const movedId = crypto.randomUUID();
    other.memos[movedId] = { ...kept, file };
    delete this.data.memos[id];
    delete this.held[id];
    this.commit();
    this.memosTouched();
    return {
      kind: "moved",
      info: this.info(movedId, other.memos[movedId]),
      workspace: other.workspace.name,
    };
  }

  /** Where the native side would find the file: the fake's workspace folder is its `path`. */
  private targetPath(target: FileTarget): { path: string; there: boolean } {
    const root = this.data.workspace.path;
    if (target.kind === "external")
      return { path: target.path, there: this.data.files[target.path] !== undefined };
    if (target.kind === "memo") {
      const memo = this.memo(target.id);
      return { path: `${root}/${memo.file}`, there: true };
    }
    const item = this.trashed(target.id);
    return { path: `${root}/.trash/${target.id}/${item.file}`, there: true };
  }

  async revealInFinder(target: FileTarget) {
    const { path, there } = this.targetPath(target);
    if (!there) throw new BackendError("not-found", path);
    (this.data.revealedFiles ??= []).push(path);
    this.commit();
  }

  async copyFilePath(target: FileTarget) {
    const { path } = this.targetPath(target);
    (this.data.copiedPaths ??= []).push(path);
    this.commit();
    return path;
  }

  windowStart(): WindowStart {
    return {
      label: this.label,
      macTitlebar: this.data.macTitlebar === true,
      sidebarCollapsed: this.savedLayout()?.sidebarCollapsed === true,
      sidebarWidth: parseSidebarWidth(this.savedLayout()?.sidebarWidth) ?? SIDEBAR_WIDTH.default,
    };
  }

  async startWindowDrag() {
    this.data.windowDrags = (this.data.windowDrags ?? 0) + 1;
    this.commit();
  }

  async toggleWindowZoom() {
    this.data.windowZooms = (this.data.windowZooms ?? 0) + 1;
    this.commit();
  }

  // The layout as saved, field for field: the session parser keeps only the fields it knows.
  private savedLayout(): { sidebarCollapsed?: unknown; sidebarWidth?: unknown } | null {
    if (this.hub) return this.hub.layout(this.data) as { sidebarCollapsed?: unknown } | null;
    try {
      const [window] = JSON.parse(this.data.session ?? "null")?.windows ?? [];
      return typeof window === "object" ? window : null;
    } catch {
      return null;
    }
  }

  async readWindowLayout() {
    if (this.hub) {
      const layout = this.hub.layout(this.data);
      return layout === null ? null : JSON.stringify(layout);
    }
    const [window] = parseSessionFile(this.data.session).windows;
    return window ? JSON.stringify(window) : null;
  }

  async writeWindowLayout(json: string) {
    this.refuseWhileSwitching();
    if (this.roundOpen) {
      const typing = this.whileWritingLayout;
      this.whileWritingLayout = null;
      typing?.();
    }
    if (this.hub) this.hub.writeLayout(this.data, JSON.parse(json));
    else this.data.session = JSON.stringify({ version: 2, windows: [JSON.parse(json)] });
    const layoutWrites = (this.data.layoutWrites ??= {});
    layoutWrites[this.label] = (layoutWrites[this.label] ?? 0) + 1;
    this.commit();
  }

  async takePendingOpens() {
    const pending = this.data.pending;
    this.data.pending = [];
    this.commit();
    return pending;
  }

  async claimTabs(tabs: TabRef[], reveal: boolean) {
    this.refuseWhileSwitching();
    const places = (this.data.places ??= {});
    const reveals: (() => void)[] = [];
    const claims = tabs.map((tab) => {
      const owner = places[placeKey(tab)];
      if (owner === undefined || owner === this.label) {
        places[placeKey(tab)] = this.label;
        return true;
      }
      if (reveal) {
        (this.data.reveals ??= []).push({ label: owner, tab });
        if (this.hub) reveals.push(this.hub.reveal(this.data, owner, tab));
      }
      return false;
    });
    this.commit();
    for (const tell of reveals) tell();
    return claims;
  }

  async releaseTab(tab: TabRef) {
    if (this.switching) return;
    const places = this.data.places ?? {};
    if (places[placeKey(tab)] !== this.label) return;
    delete places[placeKey(tab)];
    this.commit();
  }

  /** As `Places::externals`: every window's, by path. */
  async listOpenExternals() {
    const prefix = placeKey({ kind: "external", path: "" });
    return Object.keys(this.data.places ?? {})
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length))
      .sort();
  }

  /** A tab let go at `at` goes to the window of `dropTargets` there when it is another open window
   * of this workspace (with a hub), else to a new window, as the Rust side's does. */
  async tearOffTab(
    tab: string,
    ref: TabRef,
    at?: { x: number; y: number },
  ): Promise<"moved" | "window"> {
    if (this.tearOffBusy || this.inSwitch || this.switching)
      throw new BackendError("window-busy", `${this.label} is closing or switching`);
    const gate = this.tearOffGate;
    this.tearOffGate = null;
    await gate;
    const entry: unknown = JSON.parse(tab);
    if (typeof entry !== "object" || entry === null || Array.isArray(entry))
      throw new BackendError("bad-request", "a tab is a JSON object");
    const places = (this.data.places ??= {});
    if (places[placeKey(ref)] !== this.label)
      throw new BackendError("io", `${this.label} does not hold the tab`);
    const target = at && this.dropTarget(at);
    if (at && target && this.hub) {
      const [x, y] = [at.x - target.x, at.y - target.y];
      const handOver = this.hub.moveTo(this.data, target.label, tab, ref, x, y);
      this.commit();
      handOver();
      return "moved";
    }
    (this.data.tornOff ??= []).push(
      at ? { tab: entry as SessionTab, at } : { tab: entry as SessionTab },
    );
    if (this.hub) {
      const label = this.hub.adopt(this.data, entry, ref);
      this.commit();
      this.hub.open(label);
      return "window";
    }
    places[placeKey(ref)] = `ws-${this.data.tornOff.length + 1}`;
    this.commit();
    return "window";
  }

  async showPopupMenu(items: PopupMenuItem[], at?: MenuPoint) {
    (this.data.popupMenus ??= []).push(items);
    (this.data.popupMenuAts ??= []).push(at ?? null);
    this.commit();
    return this.data.popupMenuPick ?? null;
  }

  async openExternal(path: string): Promise<ExternalInfo> {
    const data = this.data.files[path];
    const draft = this.data.drafts[path];
    this.bases[path] = draft ? draft.base : (data ?? null);
    return {
      path,
      exists: data !== undefined,
      size: data === undefined ? 0 : fromBase64(data).length,
      kind: kindOf(path),
      draft: draft ? { diskChanged: draft.base !== (data ?? null) } : null,
    };
  }

  /** An open file without a draft takes what was read as its base, as the Rust side does. */
  async readExternal(path: string) {
    const data = this.data.files[path];
    const bytes = data === undefined ? new Uint8Array() : textOnly(fromBase64(data), path);
    if (path in this.bases && !this.data.drafts[path]) this.bases[path] = data ?? null;
    return bytes;
  }

  async readExternalDraft(path: string) {
    const draft = this.data.drafts[path];
    if (!draft) throw new BackendError("not-found", path);
    return fromBase64(draft.data);
  }

  async keepExternalDraft(path: string, bytes: Uint8Array) {
    const base = path in this.bases ? this.bases[path] : (this.data.files[path] ?? null);
    this.data.drafts[path] = { base, data: toBase64(bytes) };
    this.commit();
  }

  async discardExternalDraft(path: string) {
    delete this.data.drafts[path];
    this.commit();
  }

  /** As `ExternalFiles::rebase`: the base, and the draft's, become what the file holds now. */
  async rebaseExternal(path: string) {
    const base = this.data.files[path] ?? null;
    this.bases[path] = base;
    const draft = this.data.drafts[path];
    if (draft) draft.base = base;
    this.commit();
  }

  /** As `ExternalFiles::save`: refused when the file holds neither its base nor `bytes`. */
  async saveExternal(path: string, bytes: Uint8Array, overwrite = false) {
    const data = toBase64(bytes);
    const disk = this.data.files[path];
    if (!overwrite && path in this.bases && disk !== undefined)
      if (disk !== this.bases[path] && disk !== data)
        throw new BackendError("conflict", "the file was changed by another app");
    this.data.files[path] = data;
    delete this.data.drafts[path];
    this.bases[path] = data;
    this.commit();
  }

  async watchExternal(path: string) {
    const watched = (this.data.watched ??= {});
    watched[path] = (watched[path] ?? 0) + 1;
    this.commit();
  }

  async unwatchExternal(path: string) {
    const watched = (this.data.watched ??= {});
    if (!watched[path]) return;
    watched[path] -= 1;
    if (watched[path] === 0) delete watched[path];
    this.commit();
  }

  /** The seed's workspaces as they are listed; one with no `order` keeps its place in the seed. */
  async listWorkspaces(): Promise<WorkspaceListItem[]> {
    return this.data.workspaces.map((each, place) => ({
      ...each,
      order: each.order === undefined ? (each.missing ? null : place) : each.order,
      hidden: each.hidden ?? false,
      orderable: each.orderable ?? !each.missing,
    }));
  }

  /** The native side's `set_workspace_order`: every window's switcher follows, this one's too. A
   * workspace `order` leaves out goes after the ones it names. */
  async setWorkspaceOrder(order: string[], hidden: string[]) {
    if (this.data.failWorkspaceOrder) {
      this.data.failWorkspaceOrder -= 1;
      this.commit();
      throw new BackendError("io", "the workspace order could not be written");
    }
    const listed = this.data.workspaces.filter((each) => !each.missing);
    listed.forEach((each, place) => {
      const at = order.indexOf(each.path);
      each.order = at < 0 ? order.length + place : at;
      each.hidden = hidden.includes(each.path);
    });
    this.commit();
    this.workspacesChanged();
    this.hub?.send(this.hub.siblings(this.data), { type: "workspaces" });
  }

  async createWorkspace(name: string) {
    if (!validName(name)) throw new BackendError("invalid-name", name);
    if (this.data.workspaces.some((w) => sameName(w.name, name)))
      throw new BackendError("already-exists", name);
    const path = `/fake/${name}`;
    this.data.workspaces.push({ name, path, open: false, windows: 0, missing: false });
    (this.data.otherWorkspaces ??= {})[path] = {
      workspace: {
        id: `workspace-${name}`,
        name,
        title: name,
        path,
        deviceId: this.data.workspace.deviceId,
      },
      memos: {},
      session: null,
    };
    this.commit();
    return path;
  }

  /** As `AppCore::rename_workspace`: a workspace a window shows is refused (`workspace-open`). */
  async renameWorkspace(path: string, name: string) {
    const listed = this.workspaceToManage(path);
    const trimmed = name.trim();
    if (!validName(trimmed)) throw new BackendError("invalid-name", trimmed);
    if (trimmed === listed.name) return path;
    if (this.data.workspaces.some((w) => w !== listed && sameName(w.name, trimmed)))
      throw new BackendError("already-exists", trimmed);
    const to = `${path.slice(0, path.lastIndexOf("/"))}/${trimmed}`;
    Object.assign(listed, { name: trimmed, path: to });
    const others = (this.data.otherWorkspaces ??= {});
    const other = others[path];
    if (other) {
      delete others[path];
      others[to] = {
        ...other,
        workspace: { ...other.workspace, name: trimmed, title: trimmed, path: to },
      };
    }
    this.commit();
    this.workspacesChanged();
    this.hub?.send(this.hub.siblings(this.data), { type: "workspaces" });
    return to;
  }

  async workspaceMemoCount(path: string) {
    this.workspaceToManage(path);
    const memos =
      path === this.data.workspace.path
        ? this.data.memos
        : this.data.otherWorkspaces?.[path]?.memos;
    return Object.keys(memos ?? {}).length;
  }

  /** As `AppCore::trash_workspace`: it leaves the list, its memos with it. */
  async trashWorkspace(path: string) {
    const listed = this.workspaceToManage(path);
    this.data.workspaces = this.data.workspaces.filter((w) => w !== listed);
    delete this.data.otherWorkspaces?.[path];
    (this.data.trashedWorkspaces ??= []).push(path);
    this.commit();
    this.workspacesChanged();
    this.hub?.send(this.hub.siblings(this.data), { type: "workspaces" });
  }

  /** The listed workspace at `path`, refused while a window shows it. */
  private workspaceToManage(path: string): FakeWorkspace {
    const listed = this.data.workspaces.find((w) => w.path === path && !w.missing);
    if (!listed) throw new BackendError("not-a-workspace", `${path} is not a tote workspace`);
    if (listed.open || listed.windows > 0 || path === this.data.workspace.path)
      throw new BackendError("workspace-open", `a window shows ${path}`);
    return listed;
  }

  /** The native side's switch (`windows::switch`, `lifecycle::switch_window`): a workspace a window
   * shows already comes forward and this window stays; any other is switched to after this
   * window writes its tabs, the current workspace taking its place among `otherWorkspaces`, and
   * the page reloads as the app's does. With a hub, whose windows share one workspace's memos,
   * the window only leaves it in the counts and tells the others; its page stays. */
  async switchWorkspace(path: string): Promise<"focused" | "switching"> {
    if (path === this.data.workspace.path) return "focused";
    const target = this.data.workspaces.find((w) => w.path === path);
    if (target && target.windows > 0) {
      this.data.focusedWorkspace = path;
      this.commit();
      return "focused";
    }
    const other = this.data.otherWorkspaces?.[path];
    if (!target || !other)
      throw new BackendError("not-a-workspace", `${path} is not a tote workspace`);
    this.inSwitch = true;
    try {
      return await this.switchTo(path, target, other);
    } finally {
      this.inSwitch = false;
    }
  }

  /** `switchWorkspace` once the target is known to be another workspace shown nowhere. */
  private async switchTo(
    path: string,
    target: FakeWorkspace,
    other: NonNullable<FakeData["otherWorkspaces"]>[string],
  ): Promise<"switching"> {
    // A tab that could not be written: the native side asks, and the fake takes 「취소」.
    if ((await this.flushThisWindow()) !== undefined) {
      this.stay();
      return "switching";
    }
    if (this.switchDelayMs) await new Promise((resolve) => setTimeout(resolve, this.switchDelayMs));
    const gate = this.switchGate;
    this.switchGate = null;
    await gate;
    if (this.data.unopenable?.includes(path)) {
      this.notice(`워크스페이스를 열지 못했습니다: ${path} cannot be opened`);
      this.stay();
      return "switching";
    }
    const data = this.data;
    const left = data.workspaces.find((w) => w.path === data.workspace.path);
    if (left) Object.assign(left, { windows: left.windows - 1, open: left.windows > 1 });
    Object.assign(target, { windows: target.windows + 1, open: true });
    if (this.hub) {
      this.commit();
      this.hub.send(this.hub.siblings(data), { type: "workspaces" });
      return "switching";
    }
    const others = (data.otherWorkspaces ??= {});
    others[data.workspace.path] = {
      workspace: data.workspace,
      memos: data.memos,
      session: data.session,
      trash: data.trash ?? {},
    };
    delete others[path];
    Object.assign(data, {
      workspace: other.workspace,
      memos: other.memos,
      session: other.session,
      trash: other.trash ?? {},
    });
    data.pending = [];
    const places = data.places ?? {};
    for (const [key, owner] of Object.entries(places)) if (owner === this.label) delete places[key];
    this.commit();
    this.switching = true;
    location.reload();
    return "switching";
  }

  private refuseWhileSwitching(): void {
    if (this.switching)
      throw new BackendError("bad-request", `${this.label} is switching workspaces`);
  }

  /** Asks this window to write everything (`onFlush`) and waits for its answer. As the native
   * side's round (`FlushCoordinator::expire` in src-tauri/src/app/flush.rs), one that runs out of
   * time on a window still writing ends with what the window said it holds, as a reason to ask.
   * A window that said nothing is waited for without end, which the native side does not do. */
  private flushThisWindow(goal: FlushGoal = "switch"): Promise<string | undefined> {
    // Apart from the ids tests hand `requestFlush`.
    const id = 1_000_000 + ++this.flushRounds;
    const answered = new Promise<string | undefined>((resolve) =>
      this.flushWaiters.set(id, resolve),
    );
    const timeout = setTimeout(() => {
      const unwritten = this.flushUnwritten.get(id);
      if (unwritten === undefined) return;
      this.flushExpired.add(id);
      this.flushWaiters.get(id)?.(unwritten);
      this.flushWaiters.delete(id);
    }, FLUSH_TIMEOUT_MS);
    this.roundOpen = true;
    this.requestFlush(id, goal);
    return answered.finally(() => {
      clearTimeout(timeout);
      this.flushUnwritten.delete(id);
      this.roundOpen = false;
    });
  }

  async listVersions(id: string): Promise<Version[]> {
    const copies = [...(this.data.backups?.[id] ?? [])].sort((a, b) =>
      a.snapshot < b.snapshot ? 1 : a.snapshot > b.snapshot ? -1 : 0,
    );
    const runs: { snapshot: string; until: string; file: string; text: string }[] = [];
    for (const copy of copies) {
      const run = runs.at(-1);
      if (run && run.text === copy.text) {
        run.snapshot = copy.snapshot;
        run.file = copy.file;
      } else {
        runs.push({ ...copy, until: copy.snapshot });
      }
    }
    return Promise.all(
      runs.map(async ({ snapshot, until, file, text }) => {
        const size = new TextEncoder().encode(text).length;
        return { snapshot, until, file, size, sha256: await sha256(text) };
      }),
    );
  }

  async readVersion(snapshot: string, file: string) {
    const version = Object.values(this.data.backups ?? {})
      .flat()
      .find((v) => v.snapshot === snapshot && v.file === file);
    if (!version) throw new BackendError("not-found", `${snapshot}/${file}`);
    return new TextEncoder().encode(version.text);
  }

  async revealBackups() {
    this.data.revealed = (this.data.revealed ?? 0) + 1;
    this.commit();
  }

  async openLink(url: string) {
    (this.data.openedLinks ??= []).push(url);
    this.commit();
    if (!isOpenableLink(url)) throw new BackendError("bad-request", `열 수 없는 링크: ${url}`);
  }

  async windowFrame(): Promise<WindowFrame | null> {
    return null;
  }

  async pickFiles() {
    const picks = this.data.picks;
    this.data.picks = [];
    this.commit();
    return picks;
  }

  private updateLog(): NonNullable<FakeData["update"]> {
    return (this.data.update ??= {
      installCalls: 0,
      restartCalls: 0,
      restarted: false,
      memosAtRestart: null,
    });
  }

  /** As `Updates::current`: the update found, with how far it is now. */
  async currentUpdate() {
    return this.foundUpdate && { ...this.foundUpdate, status: this.updateStatus() };
  }

  /** As `Updates::begin_install`: only the version shown, refused while one runs, and nothing
   * downloaded (no call counted) once one is installed. One whose channel was left as it was
   * downloaded is dropped, as `update::run_install` does. */
  async installUpdate(version: string, onProgress: (progress: UpdateProgress) => void) {
    const gone = () => new BackendError("no-update", "설치할 업데이트가 없습니다");
    if (!this.foundUpdate) throw gone();
    if (this.foundUpdate.version !== version)
      throw new BackendError("other-update", "다른 버전의 업데이트가 있습니다");
    if (this.installing || this.installingElsewhere)
      throw new BackendError("installing", "다른 창에서 업데이트를 다운로드하는 중입니다");
    if (this.updateInstalled) return;
    this.installing = true;
    try {
      this.updateLog().installCalls += 1;
      this.commit();
      const total = 4_000_000;
      onProgress({ kind: "progress", done: total / 2, total });
      await this.installGate?.promise;
      const fails = this.nextInstallFails;
      this.nextInstallFails = null;
      if (this.leftBehind) {
        this.leftBehind = false;
        this.withdrawUpdate();
        throw gone();
      }
      if (fails !== null) throw new BackendError("update-failed", fails);
      onProgress({ kind: "progress", done: total, total });
      onProgress({ kind: "installing" });
      this.updateInstalled = true;
    } finally {
      this.installing = false;
    }
  }

  /** As `lifecycle::begin_restart`: the window writes everything for a quit, then tote starts
   * again — here, `restarted` is set with the memos as they are then. */
  async restartForUpdate() {
    if (!this.updateInstalled)
      throw new BackendError("not-installed", "이번 실행에서 설치한 업데이트가 없습니다");
    const next = this.nextRestart;
    this.nextRestart = null;
    if (next === "busy") throw new BackendError("busy", "다른 창에서 저장하는 중입니다");
    this.updateLog().restartCalls += 1;
    this.commit();
    // Rust answers once the round has begun; the restart comes when it ends.
    void this.flushThisWindow("quit").then(() => {
      if (next === "refused") {
        for (const handler of this.handlers.restartOff) handler();
        return;
      }
      const log = this.updateLog();
      log.restarted = true;
      log.memosAtRestart = Object.fromEntries(
        Object.entries(this.data.memos).map(([id, memo]) => [id, decode(memo.data)]),
      );
      this.commit();
    });
  }

  onRestartOff(handler: () => void) {
    this.handlers.restartOff.push(handler);
    return () => {
      this.handlers.restartOff = this.handlers.restartOff.filter((each) => each !== handler);
    };
  }

  async flushWriting(id: number, unwritten?: string) {
    (this.data.flushWriting ??= []).push(unwritten === undefined ? { id } : { id, unwritten });
    this.commit();
    if (!this.flushWaiters.has(id)) return;
    if (unwritten === undefined) this.flushUnwritten.delete(id);
    else this.flushUnwritten.set(id, unwritten);
  }

  async flushDone(id: number, blocked?: string) {
    this.data.flushed.push(blocked === undefined ? { id } : { id, blocked });
    this.commit();
    this.flushWaiters.get(id)?.(blocked);
    this.flushWaiters.delete(id);
    return !(this.staleFlush || this.flushExpired.delete(id));
  }

  async closeWindow() {
    this.data.windowClosed = true;
    this.commit();
    if (!this.hub) return;
    this.closed();
    window.close();
  }

  async extensionRegistry(): Promise<ExtensionRegistry> {
    // Bundled extensions cannot be switched off, as in the real registry.
    const bundled = fakeRegistry as ExtensionRegistry;
    const user = this.data.userExtensions.map((e) => ({
      ...e,
      enabled: !this.data.settings.extensions.disabled.includes(e.id),
    }));
    const userThemes = user
      .filter((e) => e.enabled)
      .flatMap((e) => {
        const pkg = Object.values(this.data.packages).find(
          (p) => `${p.publisher}.${p.name}` === e.id && p.version === e.version,
        );
        return (pkg?.themes ?? []).map((t) => ({ ...t, extension: e.id }));
      });
    // In precedence order, as Rust builds it: the user's first unless 「bundled」 goes first.
    const themes =
      this.data.settings.extensions.precedence === "bundled"
        ? [...bundled.themes, ...userThemes]
        : [...userThemes, ...bundled.themes];
    return {
      ...bundled,
      extensions: [...bundled.extensions, ...user],
      themes,
      problems: [...bundled.problems, ...(this.data.problems ?? [])],
      viewers: [...bundled.viewers, ...this.data.extraViewers.map((v) => v.info)],
    };
  }

  async readExtensionFile(extensionId: string, path: string) {
    const text = this.data.extensionFiles[`${extensionId}/${path}`];
    if (text !== undefined) return new TextEncoder().encode(text);
    if (typeof fetch !== "function" || typeof location === "undefined")
      throw new BackendError("not-found", `${extensionId}/${path}`);
    const response = await fetch(this.viewerUrl(extensionId, path));
    if (!response.ok) throw new BackendError("not-found", `${extensionId}/${path}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  async installExtension(path: string, replace: boolean) {
    const pkg = this.data.packages[path];
    if (!pkg) throw new BackendError("invalid-extension", path);
    const id = `${pkg.publisher}.${pkg.name}`;
    const existing = this.data.userExtensions.find((e) => e.id === id);
    if (existing && !replace)
      throw new BackendError("already-installed", `${id} ${existing.version}`);
    this.data.userExtensions = this.data.userExtensions.filter((e) => e.id !== id);
    const summary: ExtensionSummary = {
      id,
      version: pkg.version,
      displayName: pkg.displayName ?? pkg.name,
      source: "user",
      // One switched off stays so when it is installed again.
      enabled: !this.data.settings.extensions.disabled.includes(id),
      path: `/fake/extensions/${id}@${pkg.version}`,
      modified: (this.data.installs = (this.data.installs ?? 0) + 1),
    };
    this.data.userExtensions.push(summary);
    this.commit();
    this.configTouched();
    return summary;
  }

  async removeExtension(id: string) {
    if (!this.data.userExtensions.some((e) => e.id === id)) throw new BackendError("not-found", id);
    this.data.userExtensions = this.data.userExtensions.filter((e) => e.id !== id);
    this.data.settings.extensions.disabled = this.data.settings.extensions.disabled.filter(
      (d) => d !== id,
    );
    this.commit();
    this.configTouched();
  }

  async setExtensionEnabled(id: string, enabled: boolean) {
    const disabled = this.data.settings.extensions.disabled.filter((d) => d !== id);
    if (!enabled) disabled.push(id);
    this.data.settings.extensions.disabled = disabled;
    this.commit();
    this.configTouched();
  }

  async settings() {
    const settings = structuredClone(this.data.settings);
    // An old seed has no `editor`, or one without the later fields; Rust reads them as defaults.
    settings.editor = { ...DEFAULT_EDITOR_SETTINGS, ...settings.editor };
    // An old seed has no `updates`; Rust reads a missing one as on.
    settings.updates = { channel: "stable", ...(settings.updates ?? { autoCheck: true }) };
    settings.sidebar ??= { preview: true, sort: "modified-desc" };
    // An old seed has no `trash`; Rust reads a missing one as the default.
    settings.trash ??= { retentionDays: 60 };
    // Rust reads a theme of the wrong shape, or none, as auto (`lenient`).
    if (settings.theme && !isThemeChoice(settings.theme.mode)) settings.theme.mode = "auto";
    // Rust drops a bad entry as it reads the file (`shortcut_overrides`); a seed is that file.
    if (settings.shortcuts) {
      settings.shortcuts = sanitizeShortcuts(settings.shortcuts);
      if (Object.keys(settings.shortcuts).length === 0) delete settings.shortcuts;
    }
    // As `Settings::load_with_aside`: a global entry an app command's key beats goes.
    if (settings.globalShortcuts) {
      settings.globalShortcuts = sanitizeGlobalShortcuts(
        settings.globalShortcuts,
        settings.shortcuts ?? {},
      );
      if (Object.keys(settings.globalShortcuts).length === 0) delete settings.globalShortcuts;
    }
    // An old seed has no `tray`; Rust reads a missing one as off.
    settings.tray ??= { visible: false };
    return settings;
  }

  async patchSettings(patch: SettingsPatch) {
    // Rust compares with the saved map before it changes anything (`SHORTCUTS_CHANGED`).
    if (patch.shortcutsExpected !== undefined) {
      const saved = sanitizeShortcuts(this.data.settings.shortcuts ?? {});
      if (!sameShortcutMaps(withoutDefaults(patch.shortcutsExpected), withoutDefaults(saved)))
        throw new BackendError("bad-request", "shortcuts changed");
    }
    // Rust refuses the whole patch over one entry (`shortcuts::validate`, an `InvalidInput`).
    const refused = patch.shortcuts === undefined ? null : refusedShortcut(patch.shortcuts);
    if (refused !== null)
      throw new BackendError("bad-request", `단축키를 저장할 수 없습니다: ${refused}`);
    // `global_shortcuts::validate` on the two maps the patch leaves.
    if (patch.shortcuts !== undefined || patch.globalShortcuts !== undefined) {
      const global = refusedGlobalShortcut(
        patch.globalShortcuts ?? this.data.settings.globalShortcuts ?? {},
        patch.shortcuts ?? this.data.settings.shortcuts ?? {},
      );
      if (global !== null)
        throw new BackendError("bad-request", `전역 단축키를 저장할 수 없습니다: ${global}`);
    }
    // Rust refuses a patch whose theme is neither a mode nor an extension and label (`ThemeChoice`).
    if (patch.themeMode != null && !isThemeChoice(patch.themeMode))
      throw new BackendError("bad-request", "themeMode: data did not match any variant");
    // As serde refuses a variant `Indent` does not have.
    if (patch.editorIndent != null && !["spaces-2", "spaces-4", "tab"].includes(patch.editorIndent))
      throw new BackendError("bad-request", "editorIndent: unknown variant");
    const settings = this.data.settings;
    // `undefined` is what JSON leaves out on the way to Rust: such a field is kept.
    if (patch.workspaceRoot !== undefined) settings.workspaceRoot = patch.workspaceRoot;
    // Rust reads `null` here as no change (`Option`).
    if (patch.themeMode != null) settings.theme.mode = patch.themeMode;
    if (patch.precedence !== undefined) settings.extensions.precedence = patch.precedence;
    // An old seed has no `editor`, or one without the later fields.
    settings.editor = { ...DEFAULT_EDITOR_SETTINGS, ...settings.editor };
    settings.updates ??= { autoCheck: true };
    settings.sidebar ??= { preview: true, sort: "modified-desc" };
    if (patch.updatesAutoCheck !== undefined) settings.updates.autoCheck = patch.updatesAutoCheck;
    if (patch.updatesChannel !== undefined) {
      const before = settings.updates.channel ?? "stable";
      settings.updates.channel = patch.updatesChannel;
      if (patch.updatesChannel !== before) this.leaveChannel();
    }
    if (patch.sidebarSort !== undefined) settings.sidebar.sort = patch.sidebarSort;
    if (patch.sidebarPreview !== undefined) settings.sidebar.preview = patch.sidebarPreview;
    // As `patch_retention_days`: rounded, held to 1–3650, less than a day being off.
    if (patch.trashRetentionDays !== undefined) {
      const days = patch.trashRetentionDays === null ? 0 : Math.round(patch.trashRetentionDays);
      settings.trash = { retentionDays: days >= 1 ? Math.min(days, 3650) : null };
    }
    if (patch.editorLineNumbers !== undefined)
      settings.editor.lineNumbers = patch.editorLineNumbers;
    // Rust takes any number and clamps it, rounding a fraction.
    if (patch.editorFontSize !== undefined)
      settings.editor.fontSize = Math.min(
        EDITOR_FONT_SIZE_MAX,
        Math.max(EDITOR_FONT_SIZE_MIN, Math.round(patch.editorFontSize)),
      );
    if (patch.editorFontFamily !== undefined) settings.editor.fontFamily = patch.editorFontFamily;
    if (patch.editorWrap !== undefined) settings.editor.wrap = patch.editorWrap;
    if (patch.editorIndent !== undefined) settings.editor.indent = patch.editorIndent;
    if (patch.editorCharCount !== undefined) settings.editor.charCount = patch.editorCharCount;
    if (patch.editorFoldGutter !== undefined) settings.editor.foldGutter = patch.editorFoldGutter;
    // The whole map, which Rust leaves out of the JSON when it is empty.
    if (patch.shortcuts !== undefined) {
      if (Object.keys(patch.shortcuts).length > 0)
        settings.shortcuts = structuredClone(patch.shortcuts);
      else delete settings.shortcuts;
    }
    if (patch.globalShortcuts !== undefined) {
      if (Object.keys(patch.globalShortcuts).length > 0)
        settings.globalShortcuts = structuredClone(patch.globalShortcuts);
      else delete settings.globalShortcuts;
    }
    if (patch.trayVisible !== undefined) settings.tray = { visible: patch.trayVisible };
    this.commit();
    this.configTouched();
  }

  async shortcutTable(): Promise<ShortcutTable> {
    const kept = sanitizeShortcuts(this.data.settings.shortcuts ?? {});
    const current = resolveShortcuts(kept);
    return {
      commands: FAKE_SHORTCUT_COMMANDS.map((command, at) => ({
        ...command,
        current: current[at],
        ...(gaveWay(command, kept) ? { yielded: true as const } : {}),
      })),
      fixed: structuredClone(FAKE_FIXED_SHORTCUTS),
    };
  }

  async globalShortcutTable(): Promise<GlobalShortcutTable> {
    const { settings } = this.data;
    return globalShortcutTable(
      settings.globalShortcuts ?? {},
      settings.shortcuts ?? {},
      this.data.refusedGlobalKeys ?? [],
    );
  }

  async suspendShortcuts(on: boolean) {
    this.data.shortcutsSuspended = on;
    (this.data.suspendShortcutCalls ??= []).push(on);
    this.commit();
  }

  async runMenuCommand(id: string) {
    // Rust runs only an app command (`menu::run_command`).
    if (!FAKE_SHORTCUT_COMMANDS.some((command) => command.id === id))
      throw new BackendError("bad-request", `no app command ${id}`);
    (this.data.menuCommandRuns ??= []).push(id);
    this.commit();
    this.menu(id);
  }

  async appVersion() {
    return this.data.version ?? "1.0.0";
  }

  async cliStatus(): Promise<CliStatus> {
    return structuredClone(this.data.cli ?? { state: "missing" });
  }

  async installCli(): Promise<CliStatus> {
    this.data.cliInstalls = (this.data.cliInstalls ?? 0) + 1;
    const { cli, cliFails } = this.data;
    if (cliFails) throw new BackendError("io", cliFails);
    if (cli?.state === "taken")
      throw new BackendError(
        "already-exists",
        `${cli.at}에 Tote Notes가 만들지 않은 파일이 이미 있습니다`,
      );
    if (cli?.state !== "installed")
      this.data.cli = { state: "installed", at: "/usr/local/bin/tote", onPath: true };
    this.commit();
    return this.cliStatus();
  }

  viewerUrl(extensionId: string, entry: string) {
    const extra = this.data.extraViewers.find(
      (v) => v.info.extension === extensionId && v.info.entry === entry,
    );
    return extra?.url ?? `/extensions/${encodeURIComponent(extensionId)}/${entry}`;
  }

  private sourceBytes(source: FileSource): {
    name: string;
    data: string;
    folder: Record<string, string>;
    dirKey: (name: string) => string;
  } | null {
    if (source.kind === "memo") {
      const memo = this.data.memos[source.id];
      if (!memo) return null;
      const folder: Record<string, string> = {};
      for (const m of Object.values(this.data.memos)) folder[m.file] = m.data;
      return { name: memo.file, data: memo.data, folder, dirKey: (n) => n };
    }
    const data = this.data.files[source.path];
    if (data === undefined) return null;
    const dir = source.path.slice(0, source.path.lastIndexOf("/") + 1);
    return { name: basename(source.path), data, folder: this.data.files, dirKey: (n) => dir + n };
  }

  async issueFileToken(source: FileSource, owner: string) {
    (this.data.fileTokenRequests ??= []).push(source);
    this.commit();
    const found = this.sourceBytes(source);
    if (!found) throw new BackendError("not-found", JSON.stringify(source));
    return this.issue(owner, found.name, found.data);
  }

  async revokeFileTokens(owner: string) {
    delete this.data.tokens[owner];
    this.commit();
  }

  async resolveRelative(source: FileSource, relative: string, owner: string) {
    const name = relative.startsWith("./") ? relative.slice(2) : relative;
    if (!name || name.includes("/") || name === "..") return null;
    const found = this.sourceBytes(source);
    const data = found?.folder[found.dirKey(name)];
    if (data === undefined) return null;
    return this.issue(owner, name, data);
  }

  async scanText(source: FileSource) {
    const found = this.sourceBytes(source);
    if (!found) throw new BackendError("not-found", JSON.stringify(source));
    return scanBytes(textOnly(fromBase64(found.data), JSON.stringify(source)));
  }

  async searchText(source: FileSource, query: TextQuery, fromLine: number, _requestId: number) {
    const found = this.sourceBytes(source);
    if (!found) throw new BackendError("not-found", JSON.stringify(source));
    const lines = new TextDecoder().decode(fromBase64(found.data)).split("\n");
    const pattern = searchPattern(query, "g");
    const matches: TextMatch[] = [];
    if (query.query) {
      for (let line = fromLine; line < lines.length; line++) {
        for (const m of lines[line].replace(/\r$/, "").matchAll(pattern)) {
          matches.push({
            line,
            column: new TextEncoder().encode(lines[line].slice(0, m.index)).length,
          });
          if (matches.length >= 200) return { matches, done: false, cancelled: false };
        }
      }
    }
    return { matches, done: true, cancelled: false };
  }

  async cancelTextSearch() {
    this.data.textSearchCancelled++;
    this.commit();
  }

  /** As `search_workspace` does, one memo after another in seed order: a newer `requestId` or
   * `cancelWorkspaceSearch` stops it before its next memo, the same limits truncate it, and
   * context lines follow the searcher's rule — a line between two close matches is only in the
   * earlier one's `after`. Lines are not cut to 160 characters. */
  async searchWorkspace(
    query: SearchQuery,
    requestId: number,
    onEvent: (event: SearchEvent) => void,
  ): Promise<void> {
    (this.data.workspaceSearchCalls ??= []).push({ query, requestId });
    this.commit();
    // Before the pattern is checked, as in Rust: even a bad one cancels the search before it.
    this.liveWorkspaceSearch = requestId;
    const pattern = searchPattern(query, "");
    let searched = 0;
    let total = 0;
    let truncated = false;
    let cancelled = false;
    const stopped = () => {
      if (this.liveWorkspaceSearch === requestId) return false;
      cancelled = true;
      this.data.workspaceSearchCancelled = (this.data.workspaceSearchCancelled ?? 0) + 1;
      this.commit();
      return true;
    };
    const takeFirst = this.data.searchFinishesTakenMemo === true;
    for (const [memoId, memo] of query.query ? Object.entries(this.data.memos) : []) {
      if (takeFirst && stopped()) break;
      await (this.data.searchDelayMs
        ? new Promise((resolve) => setTimeout(resolve, this.data.searchDelayMs))
        : new Promise<void>((resolve) => queueMicrotask(resolve)));
      if (!takeFirst && stopped()) break;
      const bytes = fromBase64(memo.data);
      if (bytes.length > SEARCH_MAX_FILE_BYTES || bytes.subarray(0, 8192).includes(0)) continue;
      searched++;
      const lines = new TextDecoder().decode(bytes).split("\n");
      const matches: SearchMatch[] = [];
      // The last line already sent, as a match or as context.
      let sent = -1;
      for (let line = 0; line < lines.length; line++) {
        const text = lines[line].replace(/\r$/, "");
        const found = pattern.exec(text);
        const last = matches.at(-1);
        if (!found) {
          if (last && last.line === line - 1) {
            last.after.push(text);
            sent = line;
          }
          continue;
        }
        if (matches.length === SEARCH_MAX_MATCHES_PER_FILE || total === SEARCH_MAX_MATCHES) {
          truncated = true;
          break;
        }
        total++;
        const before = line > 0 && line - 1 > sent ? [lines[line - 1].replace(/\r$/, "")] : [];
        matches.push({
          line,
          // Characters, as Rust counts them — not UTF-16 units.
          column: Array.from(text.slice(0, found.index)).length,
          text,
          before,
          after: [],
        });
        sent = line;
      }
      if (matches.length) {
        if (this.liveWorkspaceSearch !== requestId) {
          this.data.workspaceSearchLateFiles = (this.data.workspaceSearchLateFiles ?? 0) + 1;
          this.commit();
        }
        onEvent({ kind: "file", memoId, file: memo.file, matches });
      }
      // A match past the search's limit ends it; one past a file's only ends the file.
      if (total === SEARCH_MAX_MATCHES && truncated) break;
    }
    onEvent({ kind: "done", filesSearched: searched, truncated, cancelled });
  }

  /** As `find_in_memos`: the first line of each text memo holding a query, case ignored, the
   * texts compared composed (NFC) — the app gets there by sending both forms. Cancelled, `null`. With
   * `holdMemoFilter`, each answer waits for `releaseMemoFilters`. */
  async findInMemos(queries: string[], requestId: number): Promise<ContentHit[] | null> {
    (this.data.memoFilterCalls ??= []).push({ queries, requestId });
    this.commit();
    this.liveMemoFilter = requestId;
    if (this.data.holdMemoFilter)
      await new Promise<void>((resolve) => this.heldMemoFilters.push(resolve));
    const fold = (text: string) => text.normalize("NFC").toLocaleLowerCase();
    const wanted = queries.filter(Boolean).map(fold);
    const hits: ContentHit[] = [];
    if (this.liveMemoFilter === requestId && wanted.length > 0) {
      for (const [memoId, memo] of Object.entries(this.data.memos)) {
        const bytes = fromBase64(memo.data);
        if (kindOf(memo.file) !== "text" || bytes.length > SEARCH_MAX_FILE_BYTES) continue;
        if (bytes.subarray(0, 8192).includes(0)) continue;
        const lines = new TextDecoder().decode(bytes).split("\n");
        for (let line = 0; line < lines.length; line++) {
          const text = lines[line].replace(/\r$/, "");
          const folded = fold(text);
          const at = Math.min(
            ...wanted.map((query) => folded.indexOf(query)).filter((index) => index >= 0),
          );
          if (!Number.isFinite(at)) continue;
          hits.push({ memoId, line, column: at, text });
          break;
        }
      }
    }
    this.data.memoFilterAnswers = (this.data.memoFilterAnswers ?? 0) + 1;
    this.commit();
    // Cancelled: `null`, apart from an answer that found nothing.
    return this.liveMemoFilter === requestId ? hits : null;
  }

  async cancelMemoFilter() {
    this.liveMemoFilter = 0;
  }

  /** Lets the held `findInMemos` answers go (`holdMemoFilter`), the first `count` of them or all. */
  releaseMemoFilters(count = Infinity): void {
    for (const resolve of this.heldMemoFilters.splice(0, count)) resolve();
  }

  async cancelWorkspaceSearch() {
    // 0 is no search's number: the running one stops before its next memo and counts itself.
    this.liveWorkspaceSearch = 0;
  }

  /** The measurement runs against the app only; a test that turns `perf` on sees the marks. */
  perfMark(name: string) {
    if (!this.data.perf) return;
    (this.data.marks ??= []).push(name);
    this.commit();
  }

  async perfConfig() {
    return { enabled: this.data.perf ?? false, search: null };
  }

  private issue(owner: string, name: string, data: string): string {
    (this.data.tokens[owner] ??= []).push(name);
    this.commit();
    return dataUrl(name, data);
  }

  async pickExtensionPackage() {
    const picked = this.data.picks.shift() ?? null;
    this.commit();
    return picked;
  }

  async workspaceRoots() {
    return structuredClone(this.data.roots);
  }

  async pickFolder(start?: string) {
    this.data.folderStarts.push(start ?? null);
    const picked = this.data.picks.shift() ?? null;
    this.commit();
    return picked;
  }

  onConfigChanged(handler: () => void) {
    this.handlers.config.push(handler);
  }

  onMenu(handler: (id: string) => void) {
    this.handlers.menu.push(handler);
  }
  onFlush(handler: (id: number, goal: FlushGoal) => void) {
    this.handlers.flush.push(handler);
  }
  onStay(handler: () => void) {
    this.handlers.stay.push(handler);
  }
  onPending(handler: () => void) {
    this.handlers.pending.push(handler);
  }
  onFileDrop(handler: (paths: string[], at?: { x: number; y: number }) => void) {
    this.handlers.drop.push(handler);
  }
  onOutsideChange(handler: (change: OutsideChange) => void) {
    this.handlers.outside.push(handler);
  }
  onMemosChanged(handler: () => void) {
    this.handlers.memos.push(handler);
  }
  onTrashChanged(handler: () => void) {
    this.handlers.trash.push(handler);
  }
  onTrashRequest(handler: (id: string) => void) {
    this.handlers.trashRequest.push(handler);
  }
  onMoveRequest(handler: (id: string, workspace: string) => void) {
    this.handlers.moveRequest.push(handler);
  }
  onReveal(handler: (tab: TabRef) => void) {
    this.handlers.reveal.push(handler);
  }
  onWorkspacesChanged(handler: () => void) {
    this.handlers.workspaces.push(handler);
  }
  async onAdopt(handler: (tab: string, x: number, y: number) => void) {
    this.handlers.adopt.push(handler);
  }
  onFullscreen(handler: (fullscreen: boolean) => void) {
    this.handlers.fullscreen.push(handler);
    // As the app's first answer: after the call, not in it.
    const fullscreen = this.data.fullscreen === true;
    queueMicrotask(() => handler(fullscreen));
  }

  /** The window a tab let go at `at` goes to: the first of `dropTargets` under it — the one in
   * front — when it shows this workspace, else none (a new window). Only the other open windows
   * stand there, as the Rust side leaves out hidden and minimized ones. A window leaving (closing,
   * switching) is not modelled: the Rust side's refusal of it is tested there. */
  private dropTarget(at: { x: number; y: number }): FakeDropTarget | undefined {
    const open = this.hub?.siblings(this.data) ?? [];
    const front = (this.data.dropTargets ?? []).find(
      (each) =>
        open.includes(each.label) &&
        at.x >= each.x &&
        at.y >= each.y &&
        at.x < each.x + each.width &&
        at.y < each.y + each.height,
    );
    if (!front || (front.workspace ?? this.data.workspace.path) !== this.data.workspace.path)
      return undefined;
    return front;
  }

  private memo(id: string): FakeMemo {
    const memo = this.data.memos[id];
    if (!memo) throw new BackendError("unknown-memo", `no memo with id ${id}`);
    return memo;
  }

  private trashed(id: string): FakeTrashed {
    const item = this.data.trash?.[id];
    if (!item) throw new BackendError("unknown-memo", `nothing in the trash with id ${id}`);
    return item;
  }

  private trashedInfo(id: string, item: FakeTrashed): TrashedInfo {
    return {
      id,
      file: item.file,
      deletedMs: item.deletedMs,
      autoTitle: item.autoTitle,
      kind: kindOf(item.file),
      ...(item.language ? { language: item.language } : {}),
      ...(item.pinned ? { pinned: true } : {}),
    };
  }

  private add(file: string, autoTitle: boolean, bytes: Uint8Array): MemoInfo {
    const id = crypto.randomUUID();
    this.data.memos[id] = { file, autoTitle, data: toBase64(bytes), modifiedMs: this.tick() };
    this.held[id] = this.data.memos[id].data;
    this.commit();
    this.memosTouched();
    return this.info(id, this.data.memos[id]);
  }

  private info(id: string, memo: FakeMemo): MemoInfo {
    return {
      id,
      file: memo.file,
      autoTitle: memo.autoTitle,
      modifiedMs: memo.modifiedMs,
      size: fromBase64(memo.data).length,
      kind: kindOf(memo.file),
      ...(memo.language ? { language: memo.language } : {}),
      ...(memo.pinned ? { pinned: true } : {}),
      ...(memo.viewedMs !== undefined ? { viewedMs: memo.viewedMs } : {}),
      ...(kindOf(memo.file) === "text" ? { preview: memo.preview ?? roughPreview(memo.data) } : {}),
    };
  }

  /** Mirrors `unique_file_name`: `stem.ext`, `stem 2.ext`, … skipping names another memo has. */
  private freeName(stem: string, ext: string, own?: string): string {
    const join = (s: string) => (ext ? `${s}.${ext}` : s);
    const taken = (name: string) =>
      Object.entries(this.data.memos).some(([id, memo]) => id !== own && sameName(memo.file, name));
    let candidate = join(stem);
    for (let n = 2; taken(candidate); n++) candidate = join(`${stem} ${n}`);
    return candidate;
  }

  private tick(): number {
    this.data.clock += 1;
    return this.data.clock;
  }

  private commit(): void {
    this.hub?.saving(this.current);
    this.stored = JSON.stringify(this.current);
    this.storage.save(this.stored);
  }
}
