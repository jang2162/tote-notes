import { parseSessionFile } from "../core/session";
import type { FakeData } from "./fake";
import type { FlushGoal, TabRef } from "./types";

/** Windows for the fake backend: the pages of one browser context stand for the app's windows on
 * one workspace. They share the fake's data through `localStorage` and hear what the native side
 * would tell them on a `BroadcastChannel`; each page is the window its URL names
 * (`?window=ws-<n>`), and a new window is a page it opens. The bookkeeping follows the Rust side's
 * rules (src-tauri/src/app/mod.rs): the session file holds the open windows' layouts in opening
 * order, a window closing drops its layout unless it is the last, and a quit keeps them all. */

export const HUB_CHANNEL = "tote-fake";

/** What the native side tells a window, sent by another window's page. */
export type HubEvent =
  | { type: "flush"; id: number; goal: FlushGoal }
  | { type: "memos" }
  | { type: "trash" }
  | { type: "trash-memo"; id: string }
  | { type: "move-memo"; id: string; workspace: string }
  | { type: "reveal"; tab: TabRef }
  | { type: "adopt"; tab: string; x: number; y: number }
  | { type: "workspaces" }
  | { type: "config" };

interface HubMessage {
  to: string[];
  event: HubEvent;
  /** The window that sent it, and how many times that window had saved by then. */
  from: string;
  saves: number;
}

/** How long a notice waits for its sender's save, in ms. Below the 5 s an assertion waits, so the
 * error is out before the test gives up. */
const ARRIVAL_LIMIT_MS = 3000;

/** What the error of a save that never came starts with: `startWindows` (tests/e2e/helpers.ts)
 * fails the test over it. */
export const LOST_SAVE = "fake hub: a save never came:";

/** Asks `done` until it says yes; false once `limitMs` have passed. A test may hold the page's clock
 * (`page.clock`), which holds timers, `performance` and event times with it: the turns are a
 * `MessageChannel`'s, and the time is the one the engine stamps on a new `File`. */
export function until(done: () => boolean, limitMs: number): Promise<boolean> {
  const now = () => new File([], "").lastModified;
  const end = now() + limitMs;
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve) => {
    port1.onmessage = () => {
      const yes = done();
      if (!yes && now() < end) return port2.postMessage(null);
      port1.close();
      resolve(yes);
    };
    port2.postMessage(null);
  });
}

/** Throws `error` outside the caller, as an error of the page. */
function throwInPage(error: unknown): void {
  queueMicrotask(() => {
    throw error;
  });
}

/** The windows part of `FakeData`. */
export interface HubState {
  /** The open windows in opening order, each with the layout it wrote last, else the one it opened
   * with. */
  windows: { label: string; layout: unknown }[];
  /** The number of the last label handed out. */
  labels: number;
  /** The window a reveal brought forward last. */
  focused: string | null;
  /** The windows reopened at launch whose pages have not started yet, each with its saved layout:
   * the `i`th saved window is `ws-<i + 1>`. The native side makes every window before any page
   * runs, so a layout written meanwhile keeps theirs. Absent in old seeds. */
  reopening?: { label: string; layout: unknown }[];
}

const placeKey = (tab: TabRef) => (tab.kind === "memo" ? `memo:${tab.id}` : `external:${tab.path}`);

export class FakeHub {
  private readonly channel = new BroadcastChannel(HUB_CHANNEL);
  /** How many times this window has saved the data. */
  private saves = 0;

  constructor(readonly label: string) {}

  /** Hands the events sent to this window to `handler`, in the order they came, each once `data`
   * shows what its sender had saved. The native side tells a window only after the change is in
   * the one place every window reads; here the notice and the data travel apart, and the notice can
   * be first by a few ms — a window reading then would keep the old data, told nothing more. A save
   * that never comes (another page saved an older copy over it) drops the event and throws. */
  listen(data: () => FakeData, handler: (event: HubEvent) => void): void {
    const waiting: HubMessage[] = [];
    const handOut = async () => {
      for (; waiting.length; waiting.shift()) {
        const { event, from, saves } = waiting[0];
        const saved = () => (data().saves?.[from] ?? 0) >= saves;
        try {
          if (saved() || (await until(saved, ARRIVAL_LIMIT_MS))) handler(event);
          else
            throw new Error(`${LOST_SAVE} ${from}'s ${saves}, told ${this.label} "${event.type}"`);
        } catch (error) {
          throwInPage(error);
        }
      }
    };
    this.channel.onmessage = ({ data: message }: MessageEvent<HubMessage>) => {
      if (!message.to.includes(this.label)) return;
      waiting.push(message);
      if (waiting.length === 1) void handOut();
    };
  }

  /** Tells the windows `to`. What it tells of is saved first: they wait for this window's saves so
   * far. */
  send(to: string[], event: HubEvent): void {
    if (to.length)
      this.channel.postMessage({
        to,
        event,
        from: this.label,
        saves: this.saves,
      } satisfies HubMessage);
  }

  /** `data` is about to be saved by this window. */
  saving(data: FakeData): void {
    (data.saves ??= {})[this.label] = ++this.saves;
  }

  /** The page has started. A window the hub knows — made by `adopt` or `openFresh`, or a page
   * loaded again — keeps its layout; any other is reopened from the next layout of the session
   * file, as at launch. The first page of a launch stands for the native side reopening every
   * saved window, each under its own label: the ones whose pages have not started yet wait in
   * `reopening`. */
  register(data: FakeData): void {
    this.saves = data.saves?.[this.label] ?? 0;
    const hub = state(data);
    hub.labels = Math.max(hub.labels, labelNumber(this.label));
    if (hub.windows.some((window) => window.label === this.label)) return;
    if (!hub.windows.length && !hub.reopening?.length) {
      const saved = parseSessionFile(data.session).windows;
      hub.reopening = saved.map((layout, i) => ({ label: `ws-${i + 1}`, layout }));
      hub.labels = Math.max(hub.labels, saved.length);
    }
    const at = hub.reopening?.findIndex((window) => window.label === this.label) ?? -1;
    const layout = at < 0 ? null : hub.reopening!.splice(at, 1)[0].layout;
    hub.windows.push({ label: this.label, layout });
  }

  /** The other windows. */
  siblings(data: FakeData): string[] {
    return state(data)
      .windows.map((window) => window.label)
      .filter((label) => label !== this.label);
  }

  layout(data: FakeData): unknown {
    return state(data).windows.find((window) => window.label === this.label)?.layout ?? null;
  }

  /** This window wrote its layout: the session file is written again with the others'. A window
   * gone — the app quitting — changes nothing. */
  writeLayout(data: FakeData, layout: unknown): void {
    const window = state(data).windows.find((each) => each.label === this.label);
    if (!window) return;
    window.layout = layout;
    writeSession(data);
  }

  /** Another window holds `tab`: the native side brings it forward and has it show the tab.
   * Returns what tells that window, to call once `data` is saved. */
  reveal(data: FakeData, owner: string, tab: TabRef): () => void {
    state(data).focused = owner;
    return () => this.send([owner], { type: "reveal", tab });
  }

  /** This window's tab `ref` (`tab`, its session entry as JSON) was let go over window `to` of
   * this workspace at (`x`, `y`) in it: the place is that window's, and the native side brings it
   * forward and hands it the tab. Returns what hands it over, to call once `data` is saved. */
  moveTo(data: FakeData, to: string, tab: string, ref: TabRef, x: number, y: number): () => void {
    (data.places ??= {})[placeKey(ref)] = to;
    state(data).focused = to;
    return () => this.send([to], { type: "adopt", tab, x, y });
  }

  /** ⌥⌘N: a new, empty window. Returns its label. */
  openFresh(data: FakeData): string {
    const label = nextLabel(data);
    state(data).windows.push({ label, layout: null });
    return label;
  }

  /** This window's tab `ref` (`tab`, its session entry) goes to a new window, in the session and
   * in the places before the window is made. Returns the new window's label. */
  adopt(data: FakeData, tab: unknown, ref: TabRef): string {
    const label = nextLabel(data);
    state(data).windows.push({
      label,
      layout: { panes: [{ tabs: [tab], activeTab: 0, width: 1 }], focusedPane: 0 },
    });
    (data.places ??= {})[placeKey(ref)] = label;
    writeSession(data);
    return label;
  }

  /** Another window holds the memo being trashed: it saves and closes it, then trashes it
   * (`tote://trash-memo`). */
  trashRequest(owner: string, id: string): void {
    this.send([owner], { type: "trash-memo", id });
  }

  /** Opens the page of window `label`. */
  open(label: string): void {
    window.open(`/?window=${label}`);
  }

  /** The window has gone: its places are free, and its layout leaves the session file unless it
   * was the last window. A window reopened at launch whose page has not started is open too. */
  closed(data: FakeData): void {
    const hub = state(data);
    hub.windows = hub.windows.filter((window) => window.label !== this.label);
    const places = data.places ?? {};
    for (const [key, owner] of Object.entries(places)) if (owner === this.label) delete places[key];
    if (hub.windows.length + (hub.reopening?.length ?? 0)) writeSession(data);
  }

  /** The app quits: the session file keeps every window's layout, the windows reopen in that order
   * at the next start, and the places — in memory only — go. Writes from pages still open after
   * this change nothing. */
  quit(data: FakeData): void {
    writeSession(data);
    data.hub = { windows: [], labels: 0, focused: null };
    data.places = {};
  }
}

function state(data: FakeData): HubState {
  return (data.hub ??= { windows: [], labels: 0, focused: null });
}

function nextLabel(data: FakeData): string {
  return `ws-${++state(data).labels}`;
}

const labelNumber = (label: string) => Number(label.replace(/^ws-/, "")) || 0;

/** Labels are handed out in opening order, so the windows in label order are the file's order
 * whichever page started first. */
function writeSession(data: FakeData): void {
  const hub = state(data);
  const windows = [...hub.windows, ...(hub.reopening ?? [])]
    .sort((a, b) => labelNumber(a.label) - labelNumber(b.label))
    .map((window) => window.layout)
    .filter((layout) => layout !== null);
  data.session = JSON.stringify({ version: 2, windows });
}
