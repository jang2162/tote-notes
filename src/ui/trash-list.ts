import type { MenuPoint, TrashedInfo } from "../backend/types";
import { splitName } from "../core/names";
import { agoLabel, DAY_MS } from "../core/when";
import { onClock } from "./clock";
import { modalOpen } from "./dialogs";
import { type Controls, type OfferedButton, PLAIN_CONTROLS } from "./controls";
import { h } from "./dom";
import { kindIcon } from "./icons";
import { ListSelection, listKey } from "./list-selection";
import { belowRow } from "./memo-list";

/** What the trash list asks of the window. */
export interface TrashListHost {
  /** A row was pressed, or Enter: the trashed memo, read-only. */
  open(id: string): Promise<void>;
  /** The context menu of the rows picked (right click, ⌃click, ⇧F10): 복구, 영구 삭제. At `at`
   * from the keys, at the pointer without it. */
  menu(ids: string[], at?: MenuPoint): Promise<void>;
  /** ⌘⌫: the rows picked removed for good, once the person said so. */
  purge(ids: string[]): Promise<void>;
  /** The keys to the focused pane's tab. */
  toEditor(): void;
  /** 「← 메모」: back to the memo list. */
  back(): void;
  /** 「휴지통 비우기」. */
  empty(): void;
}

export const TRASH_EMPTY = "휴지통이 비어 있습니다";

/** When a memo went into the trash, in local time to the minute (`2026-11-01 14:05`): the digits
 * of the 「이전 버전」 list's labels (`versionLabel`) less the seconds. */
export function deletedLabel(ms: number): string {
  const at = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ` +
    `${two(at.getHours())}:${two(at.getMinutes())}`
  );
}

/** How long a memo trashed at `deletedMs` is still there when the trash empties itself after `days`;
 * nothing when it does not. In whole days, rounded down: on the day named the memo is there. An hour
 * is forgiven, for the one trashed just now to have them all. */
export function leftLabel(
  deletedMs: number,
  days: number | null,
  now: number = Date.now(),
): string | null {
  if (days === null) return null;
  const left = Math.floor((deletedMs + days * DAY_MS - now + DAY_MS / 24) / DAY_MS);
  return left < 1 ? "곧 영구 삭제" : `${left}일 뒤 영구 삭제`;
}

export interface TrashRow {
  id: string;
  file: string;
  stem: string;
  ext: string;
  kind: TrashedInfo["kind"];
  deletedMs: number;
  /** When it went, to the minute. */
  when: string;
}

/** What the trash pane shows for `items`: the rows most recently trashed first, the head's count,
 * the line in place of the rows when there are none, and whether 「휴지통 비우기」 has anything to do. */
export function trashView(items: TrashedInfo[]): {
  rows: TrashRow[];
  heading: string;
  none: string | null;
  canEmpty: boolean;
} {
  const rows = [...items]
    .sort((a, b) => b.deletedMs - a.deletedMs)
    .map(({ id, file, kind, deletedMs }) => ({
      id,
      file,
      ...splitName(file),
      kind,
      deletedMs,
      when: deletedLabel(deletedMs),
    }));
  return {
    rows,
    heading: rows.length ? `휴지통 ${rows.length}` : "휴지통",
    none: rows.length ? null : TRASH_EMPTY,
    canEmpty: rows.length > 0,
  };
}

/** A trashed row's element ID, which the list's `aria-activedescendant` names. */
const optionId = (id: string) => `trash-option-${id}`;

/** The sidebar's trash pane, in the memo list's place while it shows (memo trash spec 「휴지통
 * 화면」): 「← 메모」 and the count on top, the trashed memos — no filter, no sort — and 「휴지통
 * 비우기」 at the foot. The rows take the memo list's keys and picks (list keyboard spec 「휴지통
 * 목록」). */
export class TrashList {
  private readonly heading = h("span", { class: "trash-heading" });
  private readonly rows = h("div", { class: "trash-rows" });
  private readonly box = h("div", { class: "trash-scroller", tabIndex: 0 });
  private readonly picks = new ListSelection();
  /** The trashed memo the focused pane shows. */
  private activeId: string | null = null;
  private readonly none: HTMLElement;
  private readonly emptyButton: OfferedButton;
  readonly el: HTMLElement;
  private items: TrashedInfo[] = [];
  /** After how many days the trash lets go of a memo; null when it does not by itself. */
  private retention: number | null = null;

  constructor(
    private readonly host: TrashListHost,
    private readonly controls: Controls = PLAIN_CONTROLS,
  ) {
    this.none = controls.nothing(TRASH_EMPTY, "trash-none");
    this.emptyButton = controls.button("휴지통 비우기", "trash-empty", () => this.host.empty());
    this.el = h(
      "div",
      { class: `trash-pane ${controls.paneClass}`.trim() },
      h(
        "div",
        { class: "trash-head" },
        controls.back("메모 목록", () => this.host.back()),
        this.heading,
      ),
      this.box,
      h("div", { class: "trash-foot" }, this.emptyButton.el),
    );
    this.box.append(this.rows, this.none);
    this.box.setAttribute("role", "listbox");
    this.box.setAttribute("aria-label", "휴지통 목록");
    this.box.setAttribute("aria-multiselectable", "true");
    this.box.addEventListener("keydown", (event) => this.onKey(event));
    this.setItems([]);
    if (controls.fuller) onClock(() => this.sayWhen());
  }

  setRetention(days: number | null): void {
    if (days === this.retention) return;
    this.retention = days;
    this.sayWhen();
  }

  setActive(id: string | null): void {
    if (id === this.activeId) return;
    this.activeId = id;
    this.paint();
  }

  get count(): number {
    return this.items.length;
  }

  get(id: string): TrashedInfo | undefined {
    return this.items.find((item) => item.id === id);
  }

  setItems(items: TrashedInfo[]): void {
    this.items = items;
    const view = trashView(items);
    this.heading.textContent = view.heading;
    this.none.hidden = view.none === null;
    this.emptyButton.offer(view.canEmpty);
    this.picks.setOrder(view.rows.map((row) => row.id));
    this.rows.replaceChildren(...view.rows.map((row) => this.row(row)));
    this.sayWhen();
    this.paint();
  }

  /** How long ago each went and how long it stays; the plain screen has the date alone. */
  private sayWhen(): void {
    if (!this.controls.fuller) return;
    for (const el of this.rows.children) {
      const when = el.querySelector<HTMLElement>(".trash-when")!;
      const deletedMs = Number(when.dataset.ms);
      const left = leftLabel(deletedMs, this.retention);
      const text = [agoLabel(deletedMs), ...(left ? [left] : [])].join(" · ");
      if (when.textContent !== text) when.textContent = text;
    }
  }

  /** Marks the row on show, the rows picked and the current one. */
  private paint(): void {
    for (const el of this.rows.children) {
      const id = (el as HTMLElement).dataset.id!;
      const picked = this.picks.isPicked(id);
      el.setAttribute("aria-selected", String(picked));
      el.classList.toggle("active", id === this.activeId);
      el.classList.toggle("picked", picked);
      el.classList.toggle("current", id === this.picks.cursor);
    }
    const cursor = this.picks.cursor;
    if (cursor === null) this.box.removeAttribute("aria-activedescendant");
    else this.box.setAttribute("aria-activedescendant", optionId(cursor));
    this.box.classList.toggle("several", this.picks.size > 1);
  }

  private onKey(event: KeyboardEvent): void {
    const key = listKey(event);
    if (!key) return;
    event.preventDefault();
    if (key.kind === "held") return;
    if (key.kind === "move") {
      if (key.to === "first" || key.to === "last") this.picks.to(key.to, key.extend);
      else this.picks.step(this.stepOf(key.to), key.extend);
      this.paint();
      const cursor = this.picks.cursor;
      if (cursor !== null)
        this.box.querySelector(`[id="${optionId(cursor)}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (key.kind === "all") {
      this.picks.selectAll();
      this.paint();
    } else if (key.kind === "open") void this.openCurrent(key.toEditor);
    else if (key.kind === "delete") void this.purgePicked();
    else void this.menuFromKeys();
  }

  /** The keys on the list. */
  focus(): void {
    this.box.focus({ preventScroll: true });
  }

  /** ⇧F10: as the memo list's, the keys come back here once the menu's work is done. */
  private async menuFromKeys(): Promise<void> {
    const ids = this.picks.menuFor(this.picks.cursor);
    this.paint();
    if (ids.length === 0) return;
    await this.host.menu(ids, belowRow(this.box, optionId(this.picks.cursor ?? "")));
    if (!modalOpen()) this.box.focus({ preventScroll: true });
  }

  private stepOf(to: "up" | "down" | "page-up" | "page-down"): number {
    const row = this.rows.firstElementChild?.getBoundingClientRect().height || 46;
    const page = Math.max(1, Math.floor(this.box.clientHeight / row) - 1);
    return { up: -1, down: 1, "page-up": -page, "page-down": page }[to];
  }

  /** As the memo list's Enter: the keys stay here but for ⌘Enter and a row already on show. */
  private async openCurrent(toEditor: boolean): Promise<void> {
    const id = this.picks.cursor;
    if (id === null) return;
    if (id === this.activeId) return this.host.toEditor();
    await this.host.open(id);
    if (toEditor) this.host.toEditor();
    else if (!modalOpen()) this.box.focus({ preventScroll: true });
  }

  /** ⌘⌫ asks first (the host's question gives the keys back here when it closes). */
  private async purgePicked(): Promise<void> {
    const ids = this.picks.targets();
    if (ids.length) await this.host.purge(ids);
  }

  private openMenu(ids: string[]): void {
    this.paint();
    if (ids.length) void this.host.menu(ids);
  }

  private row(item: TrashRow): HTMLElement {
    const row = h(
      "div",
      {
        class: `trash-row kind-${item.kind}`,
        title: item.file,
        id: optionId(item.id),
        data: { id: item.id },
      },
      kindIcon(item.kind),
      h(
        "span",
        { class: "memo-text" },
        h(
          "span",
          { class: "memo-title" },
          h("span", { class: "memo-name", textContent: item.stem }),
          item.ext ? h("span", { class: "memo-ext", textContent: item.ext }) : null,
        ),
        h("span", {
          class: "trash-when",
          textContent: item.when,
          // Under the pointer once the words say how long ago (`sayWhen`).
          ...(this.controls.fuller ? { title: item.when } : {}),
          data: { ms: String(item.deletedMs) },
        }),
      ),
    );
    row.setAttribute("role", "option");
    row.setAttribute("aria-label", item.file);
    row.addEventListener("mousedown", (event) => {
      if (event.shiftKey) event.preventDefault();
    });
    row.addEventListener("click", (event) => {
      if (event.metaKey || event.shiftKey) {
        this.picks.press(item.id, { toggle: event.metaKey, range: event.shiftKey });
        this.paint();
        this.box.focus({ preventScroll: true });
        return;
      }
      this.picks.only(item.id);
      this.paint();
      void this.host.open(item.id);
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      this.openMenu(this.picks.menuFor(item.id));
    });
    return row;
  }
}
