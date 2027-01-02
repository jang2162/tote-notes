import { describeError } from "../app/errors";
import { errorCode, type TextQuery, type TextScan, type TextSearch } from "../backend/types";
import { type Controls, PLAIN_CONTROLS, type Switchable } from "../ui/controls";
import { h } from "../ui/dom";

export const LINE_HEIGHT = 20;
/** Characters of a line that are put in the DOM; the rest is summarised. */
export const DISPLAY_LINE_LIMIT = 20_000;
/** Same as CHECKPOINT_LINES in src-tauri/src/files/text.rs. */
export const CHECKPOINT_LINES = 1000;
const OVERSCAN_LINES = 20;
/** The scrolled height is cut here: WebKit clips an element near 2^25 px, which at LINE_HEIGHT
 * is about 1.67 million lines. Past it the scroll range is scaled onto the whole file. */
export const MAX_SCROLL_HEIGHT = 10_000_000;

/** The scan the Rust side makes, for the fake backend and the tests. */
export function scanBytes(bytes: Uint8Array): TextScan {
  const checkpoints = [0];
  let lines = 0;
  let lineStart = 0;
  let longest = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 10) continue;
    longest = Math.max(longest, i - lineStart);
    lines++;
    lineStart = i + 1;
    if (lines % CHECKPOINT_LINES === 0) checkpoints.push(lineStart);
  }
  longest = Math.max(longest, bytes.length - lineStart);
  return { size: bytes.length, lineCount: lines + 1, checkpoints, longestLine: longest };
}

/** The pages kept once read: the 64 used last (64,000 lines to scroll back through), or fewer when
 * they are more than 32 MB of the file — a file of very long lines. Not measured: a page let go
 * of costs one Range request to show again, the request that first read it, while a log of
 * gigabytes read to its end would otherwise stay in memory whole. The pages on screen are kept
 * whatever they weigh (`pagesToDrop`). */
export const PAGE_CACHE_PAGES = 64;
export const PAGE_CACHE_BYTES = 32 * 1024 * 1024;

export const pageOf = (line: number): number => Math.floor(line / CHECKPOINT_LINES);

/** The pages to let go of, of those kept in `used` (the one used longest ago first): from the
 * oldest on, until what is left is within both limits. A page in `shown` — on screen now — stays:
 * dropped, every scroll of a line would read it again. */
export function pagesToDrop(
  used: readonly number[],
  bytesOf: (page: number) => number,
  shown: ReadonlySet<number>,
): number[] {
  let count = used.length;
  let bytes = used.reduce((sum, page) => sum + bytesOf(page), 0);
  const dropped: number[] = [];
  for (const page of used) {
    if (count <= PAGE_CACHE_PAGES && bytes <= PAGE_CACHE_BYTES) break;
    if (shown.has(page)) continue;
    dropped.push(page);
    count--;
    bytes -= bytesOf(page);
  }
  return dropped;
}

/** Byte range [start, end) of the lines of `page`. */
export function pageRange(scan: TextScan, page: number): [number, number] {
  return [scan.checkpoints[page], scan.checkpoints[page + 1] ?? scan.size];
}

/** What is left of the inclusive byte range `requested` after a 206 whose `Content-Range` is
 * `contentRange`, or null when it came whole. `tote-file` answers at most MAX_RANGE
 * (src-tauri/src/files/range.rs) at a time, and a page of long lines can be more. */
export function continueRange(
  requested: [number, number],
  contentRange: string,
): [number, number] | null {
  const match = /^bytes (\d+)-(\d+)\//.exec(contentRange.trim());
  if (!match) return null;
  const last = Number(match[2]);
  // Only an answer that moved forward is continued, so the asking always ends.
  if (last < requested[0] || last >= requested[1]) return null;
  return [last + 1, requested[1]];
}

/** Pixels of the scroll range and of the whole file (every line at LINE_HEIGHT) that the
 * viewport can move through. */
function scrollRanges(height: number, lineCount: number): [number, number] {
  return [MAX_SCROLL_HEIGHT - height, lineCount * LINE_HEIGHT - height];
}

/** Where in the whole file (pixels, every line at LINE_HEIGHT) the viewport's top is. */
export function virtualTop(scrollTop: number, height: number, lineCount: number): number {
  if (lineCount * LINE_HEIGHT <= MAX_SCROLL_HEIGHT) return scrollTop;
  const [scroll, file] = scrollRanges(height, lineCount);
  return scroll > 0 ? Math.min(1, Math.max(0, scrollTop / scroll)) * file : 0;
}

/** The scrollTop that puts `virtual` (as `virtualTop` returns it) at the viewport's top. */
export function scrollTopFor(virtual: number, height: number, lineCount: number): number {
  if (lineCount * LINE_HEIGHT <= MAX_SCROLL_HEIGHT) return virtual;
  const [scroll, file] = scrollRanges(height, lineCount);
  return file > 0 ? Math.min(1, Math.max(0, virtual / file)) * scroll : 0;
}

export function visibleLines(
  scrollTop: number,
  height: number,
  lineCount: number,
): [number, number] {
  return linesAround(virtualTop(scrollTop, height, lineCount), height, lineCount);
}

/** The lines to draw when the viewport's top is at `top` in the whole file. */
function linesAround(top: number, height: number, lineCount: number): [number, number] {
  const start = Math.max(0, Math.floor(top / LINE_HEIGHT) - OVERSCAN_LINES);
  const end = Math.min(lineCount, Math.ceil((top + height) / LINE_HEIGHT) + OVERSCAN_LINES);
  return [start, end];
}

export function displayLine(text: string): string {
  const line = text.endsWith("\r") ? text.slice(0, -1) : text;
  if (line.length <= DISPLAY_LINE_LIMIT) return line;
  return `${line.slice(0, DISPLAY_LINE_LIMIT)} … (${line.length}자)`;
}

interface Options {
  url: string;
  scan: TextScan;
  fileName: string;
  search: (query: TextQuery, fromLine: number) => Promise<TextSearch>;
  controls?: Controls;
}

/** The read-only screen for files the editor must not load (spec 「크기별 단계」): lines come in
 * pages of CHECKPOINT_LINES through Range requests on the token URL, only the visible ones are
 * in the DOM, and search runs in the backend a page of matches at a time. */
export class LargeTextViewer {
  readonly el: HTMLElement;
  private readonly rows = h("div", { class: "large-text-rows" });
  private readonly scroller = h("div", { class: "large-text-scroller", tabIndex: 0 }, this.rows);
  private readonly count = h("span", { class: "large-text-count" });
  private readonly controls: Controls;
  private readonly input: HTMLInputElement;
  private readonly matchCase: Switchable;
  private readonly regex: Switchable;
  private readonly resize = new ResizeObserver(() => this.moveTo(this.top));
  /** The pages read, or being read, the one used longest ago first (`page`, `trimPages`). */
  private readonly pages = new Map<number, Promise<string[]>>();
  /** Where the viewport's top is in the whole file, in pixels with every line at LINE_HEIGHT.
   * On a scaled file the scroll position only approximates it, so the viewer keeps it. */
  private top = 0;
  /** The scrollTop this viewer last set; a scroll event elsewhere is the scroll bar dragged. */
  private setScrollTop = 0;
  private current = -1;
  private matches: { line: number; column: number }[] = [];
  private matchIndex = -1;
  private search: SearchRun | null = null;
  /** Numbers the renders: one that waited for its pages longer than a later one draws nothing. */
  private renders = 0;
  private destroyed = false;

  constructor(private readonly options: Options) {
    const controls = (this.controls = options.controls ?? PLAIN_CONTROLS);
    const field = controls.search("파일에서 찾기", "");
    this.input = field.input;
    this.matchCase = controls.check("대소문자 구분");
    this.regex = controls.check("정규식");
    this.input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      void this.startSearch();
    });
    const search = h(
      "div",
      { class: "large-text-search" },
      field.el,
      this.matchCase.el,
      this.regex.el,
      controls.button("이전", "", () => void this.step(-1)).el,
      controls.button("다음", "", () => void this.step(1)).el,
      this.count,
    );
    const info = h("span", {
      class: "large-text-info",
      textContent: `${options.scan.lineCount.toLocaleString("ko-KR")}줄`,
    });
    this.el = h(
      "div",
      { class: "large-text" },
      h("div", { class: "large-text-bar" }, search, info),
      this.scroller,
    );
    this.rows.style.height = `${Math.min(options.scan.lineCount * LINE_HEIGHT, MAX_SCROLL_HEIGHT)}px`;
    this.scroller.addEventListener("scroll", () => this.onScroll(), { passive: true });
    this.scroller.addEventListener("wheel", (event) => this.onWheel(event), { passive: false });
    this.scroller.addEventListener("keydown", (event) => this.onKey(event));
    this.resize.observe(this.scroller);
  }

  /** 찾기…: the keys to its field, with what is in it picked to be typed over. */
  focusFind(): void {
    this.input.focus();
    this.input.select();
  }

  goToLine(line: number): void {
    this.current = line;
    this.moveTo(line * LINE_HEIGHT - this.scroller.clientHeight / 2);
  }

  destroy(): void {
    this.destroyed = true;
    this.resize.disconnect();
    this.controls.destroy(this.el);
    this.el.remove();
  }

  private get scaled(): boolean {
    return this.options.scan.lineCount * LINE_HEIGHT > MAX_SCROLL_HEIGHT;
  }

  /** Puts the viewport's top at `top` (clamped to the file) and draws. */
  private moveTo(top: number): void {
    const height = this.scroller.clientHeight;
    const { lineCount } = this.options.scan;
    this.top = Math.max(0, Math.min(top, lineCount * LINE_HEIGHT - height));
    this.scroller.scrollTop = scrollTopFor(this.top, height, lineCount);
    this.setScrollTop = this.scroller.scrollTop;
    // Unscaled, the browser's clamped scrollTop is the position itself.
    if (!this.scaled) this.top = this.setScrollTop;
    void this.render();
  }

  private onScroll(): void {
    const { scrollTop, clientHeight } = this.scroller;
    if (this.scaled && Math.abs(scrollTop - this.setScrollTop) <= 1) return; // our own move
    // The scroll bar (or the browser) moved it: on a scaled file that is a jump in proportion.
    this.top = virtualTop(scrollTop, clientHeight, this.options.scan.lineCount);
    this.setScrollTop = scrollTop;
    void this.render();
  }

  /** On a scaled file one pixel of scrollTop is several lines, so the wheel and the keys move
   * the position itself, as far as they would move an unscaled page: reading down a log must not
   * skip lines. Unscaled files keep the browser's own scrolling. */
  private onWheel(event: WheelEvent): void {
    if (!this.scaled || event.ctrlKey) return;
    event.preventDefault();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? LINE_HEIGHT
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? this.scroller.clientHeight
          : 1;
    this.scroller.scrollLeft += event.deltaX * unit;
    if (event.deltaY) this.moveTo(this.top + event.deltaY * unit);
  }

  private onKey(event: KeyboardEvent): void {
    if (!this.scaled || event.metaKey || event.ctrlKey || event.altKey) return;
    const page = Math.max(LINE_HEIGHT, this.scroller.clientHeight - LINE_HEIGHT);
    const moves: Record<string, number> = {
      ArrowDown: 2 * LINE_HEIGHT,
      ArrowUp: -2 * LINE_HEIGHT,
      PageDown: page,
      PageUp: -page,
      " ": event.shiftKey ? -page : page,
      Home: -Infinity,
      End: Infinity,
    };
    const delta = moves[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    const end = this.options.scan.lineCount * LINE_HEIGHT;
    this.moveTo(delta === -Infinity ? 0 : delta === Infinity ? end : this.top + delta);
  }

  private page(index: number): Promise<string[]> {
    let pending = this.pages.get(index);
    // Used again: the last to go.
    if (pending) this.pages.delete(index);
    if (!pending) {
      const [start, end] = pageRange(this.options.scan, index);
      // A file ending in a newline after a whole page of lines has an empty last page: its
      // checkpoint is the file's end and a Range for it would be unsatisfiable.
      if (start >= end) return Promise.resolve([""]);
      pending = this.read(start, end)
        .then((slice) => {
          const text = new TextDecoder().decode(slice);
          const lines = text.split("\n");
          // The page ends at the next checkpoint, right after a newline — except the last page.
          if (end < this.options.scan.size || text.endsWith("\n")) lines.pop();
          return lines;
        })
        .catch((error: unknown) => {
          // Not a later read of the page, begun after this one was let go of.
          if (this.pages.get(index) === pending) this.pages.delete(index);
          throw error;
        });
    }
    this.pages.set(index, pending);
    return pending;
  }

  /** Lets go of the pages used longest ago (`pagesToDrop`), keeping those `shown` on screen.
   * Nothing else reads a page: a search runs in the backend and keeps line numbers, and the
   * scroll position is the viewer's own. */
  private trimPages(shown: ReadonlySet<number>): void {
    const bytesOf = (index: number) => {
      const [start, end] = pageRange(this.options.scan, index);
      return end - start;
    };
    for (const index of pagesToDrop([...this.pages.keys()], bytesOf, shown))
      this.pages.delete(index);
  }

  /** Bytes [start, end) of the file, in as many Range requests as the server's answers take. */
  private async read(start: number, end: number): Promise<Uint8Array> {
    const pieces: Uint8Array[] = [];
    let next: [number, number] | null = [start, end - 1];
    while (next) {
      const response: Response = await fetch(this.options.url, {
        headers: { Range: `bytes=${next[0]}-${next[1]}` },
      });
      if (!response.ok) throw new Error(`${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      // A server without Range support (the fake's data: URL) answers 200 with everything.
      if (response.status !== 206) return bytes.subarray(start, end);
      pieces.push(bytes);
      const contentRange: string | null = response.headers.get("Content-Range");
      next = contentRange === null ? null : continueRange(next, contentRange);
    }
    if (pieces.length === 1) return pieces[0];
    const whole = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
    let at = 0;
    for (const piece of pieces) {
      whole.set(piece, at);
      at += piece.length;
    }
    return whole;
  }

  private async render(): Promise<void> {
    const ticket = ++this.renders;
    const { scrollTop, clientHeight } = this.scroller;
    const [from, to] = linesAround(this.top, clientHeight, this.options.scan.lineCount);
    // Rows sit where the viewport is; on a scaled file their offset from it is the unscaled one.
    const shift = scrollTop - this.top;
    const needed = new Set<number>();
    for (let line = from; line < to; line++) needed.add(pageOf(line));
    const pages = new Map<number, string[]>();
    for (const index of needed) {
      try {
        pages.set(index, await this.page(index));
      } catch {
        pages.set(index, []);
      }
    }
    if (this.destroyed || ticket !== this.renders) return;
    // By the latest render only: an older one would let go of pages this one is still reading.
    this.trimPages(needed);
    const rows: HTMLElement[] = [];
    for (let line = from; line < to; line++) {
      const text = pages.get(pageOf(line))?.[line % CHECKPOINT_LINES] ?? "";
      const row = h("div", {
        class: `large-text-line${line === this.current ? " current" : ""}`,
        textContent: displayLine(text),
        data: { line: String(line) },
      });
      row.style.top = `${line * LINE_HEIGHT + shift}px`;
      rows.push(row);
    }
    this.rows.replaceChildren(...rows);
  }

  private query(): TextQuery {
    return {
      query: this.input.value,
      caseSensitive: this.matchCase.on,
      regex: this.regex.on,
    };
  }

  private async startSearch(): Promise<void> {
    const run: SearchRun = { query: this.query(), done: false, pending: null };
    this.search = run;
    this.matches = [];
    this.matchIndex = -1;
    await this.more(run, 0);
    if (this.search !== run || run.failed) return;
    if (this.matches.length) this.show(0);
    else this.count.textContent = "0";
  }

  /** The next page of matches of `run` from `fromLine`; a page that fills up is continued later.
   * One request at a time: a second ask while one is out waits for that one. An answer for a
   * search that has been replaced is dropped. */
  private more(run: SearchRun, fromLine: number): Promise<void> {
    if (run.done) return Promise.resolve();
    run.pending ??= this.options
      .search(run.query, fromLine)
      .then((result) => {
        if (this.destroyed || this.search !== run) return;
        this.matches.push(...result.matches);
        // A cancelled search stopped early (a newer one from this window); it is not finished.
        run.done = result.done;
      })
      .catch((error: unknown) => {
        if (this.destroyed || this.search !== run) return;
        run.done = true;
        run.failed = true;
        this.count.textContent =
          errorCode(error) === "bad-request" ? "잘못된 정규식" : describeError(error);
      })
      .finally(() => {
        run.pending = null;
      });
    return run.pending;
  }

  private async step(delta: number): Promise<void> {
    const run = this.search;
    if (!run || !this.matches.length) return this.startSearch();
    let index = this.matchIndex + delta;
    if (index >= this.matches.length && !run.done) {
      await this.more(run, this.matches[this.matches.length - 1].line + 1);
      if (this.search !== run) return;
    }
    index = (index + this.matches.length) % this.matches.length;
    this.show(index);
  }

  private show(index: number): void {
    const done = this.search?.done ?? true;
    this.matchIndex = index;
    this.count.textContent = `${index + 1} / ${this.matches.length}${done ? "" : "+"}`;
    this.goToLine(this.matches[index].line);
  }
}

/** One search: the query as it was entered — a page fetched later continues that query, not
 * what the box holds by then. */
interface SearchRun {
  query: TextQuery;
  done: boolean;
  failed?: boolean;
  pending: Promise<void> | null;
}
