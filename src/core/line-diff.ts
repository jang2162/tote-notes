/** A line of either text, or a place where lines both have were left out. */
export type DiffLine =
  | { kind: "added" | "removed" | "unchanged"; text: string }
  | { kind: "gap"; count: number };

export interface LineDiff {
  rows: DiffLine[];
  /** How many lines `to` has and `from` has not, and the other way round; `rows` may hold fewer. */
  added: number;
  removed: number;
  /** Changed lines past `MAX_ROWS`, which are in no row. */
  hidden: number;
  /** The texts are the same but for spaces, tabs and empty lines. */
  spacesOnly: boolean;
  /** Over `MAX_EDITS` apart: everything between the first line that differs and the last counts as
   * changed, lines that only moved included. */
  whole: boolean;
}

/** Longer texts are not compared: two of 20 million characters hold the page for over a second
 * (WebKit, 27 million: 1.9 s). */
export const MAX_COMPARED = 20_000_000;
/** How many lines may differ, among those both texts have somewhere, before they are no longer
 * matched up. The search costs the square of it in time and memory: 2,000 is 16 MB. */
export const MAX_EDITS = 2000;
/** More rows than anyone reads, and about as many as the page lays out without a wait one notices. */
export const MAX_ROWS = 2000;
/** A longer line is cut to this much of it, the part that differs. */
export const LONG_LINE = 2000;
/** How much of a cut line stays ahead of the part that differs. */
const LEAD = 80;
/** Shorter runs are shown rather than stood for by a gap, which takes a row itself. */
const SMALLEST_GAP = 3;

/** Two texts line by line: what goes and what comes to make `from` into `to`, with `around` lines
 * of what stays at either side. An empty text has no line; else every `\n` starts one, as the
 * editor numbers them. */
export function diffLines(from: string, to: string, { around = 2 } = {}): LineDiff {
  const a = from === "" ? [] : from.split("\n");
  const b = to === "" ? [] : to.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let [endA, endB] = [a.length, b.length];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const pairs = matches(a.slice(start, endA), b.slice(start, endB));
  const hunks = hunksBetween(pairs ?? [], endA - start, endB - start).map((hunk) => ({
    fromA: hunk.fromA + start,
    toA: hunk.toA + start,
    fromB: hunk.fromB + start,
    toB: hunk.toB + start,
  }));
  const rows = new Rows();
  let at = 0;
  for (const [index, hunk] of hunks.entries()) {
    rows.same(a, at, hunk.fromA, index === 0 ? 0 : around, around);
    rows.changed(a.slice(hunk.fromA, hunk.toA), b.slice(hunk.fromB, hunk.toB));
    at = hunk.toA;
  }
  if (hunks.length > 0) rows.same(a, at, a.length, around, 0);
  const sum = (size: (hunk: Hunk) => number) =>
    hunks.reduce((total, each) => total + size(each), 0);
  const added = sum((hunk) => hunk.toB - hunk.fromB);
  const removed = sum((hunk) => hunk.toA - hunk.fromA);
  return {
    rows: rows.list,
    added,
    removed,
    hidden: added + removed - rows.changes,
    spacesOnly: hunks.length > 0 && bare(from) === bare(to),
    whole: pairs === null,
  };
}

interface Hunk {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

const bare = (text: string) => text.replace(/\s+/g, "");

/** The stretches that are in no pair. */
function hunksBetween(
  pairs: readonly [number, number][],
  lengthA: number,
  lengthB: number,
): Hunk[] {
  const hunks: Hunk[] = [];
  let [a, b] = [0, 0];
  for (const [x, y] of [...pairs, [lengthA, lengthB] as const]) {
    if (x > a || y > b) hunks.push({ fromA: a, toA: x, fromB: b, toB: y });
    [a, b] = [x + 1, y + 1];
  }
  return hunks;
}

/** The longest list of lines both have in the same order, as pairs of places in `a` and `b`
 * (E. W. Myers, "An O(ND) Difference Algorithm"); `null` past `MAX_EDITS`. */
function matches(a: readonly string[], b: readonly string[]): [number, number][] | null {
  // A line the other has nowhere can be in no pair: without them a rewritten text is no work.
  const [inA, inB] = [new Set(a), new Set(b)];
  const places = (lines: readonly string[], other: ReadonlySet<string>) =>
    lines.flatMap((line, at) => (other.has(line) ? [at] : []));
  const [atA, atB] = [places(a, inB), places(b, inA)];
  const ids = new Map<string, number>();
  const idOf = (line: string) => {
    const known = ids.get(line);
    if (known !== undefined) return known;
    ids.set(line, ids.size);
    return ids.size - 1;
  };
  const x = Int32Array.from(atA, (at) => idOf(a[at]));
  const y = Int32Array.from(atB, (at) => idOf(b[at]));
  const [n, m] = [x.length, y.length];

  // `reach[k + offset]`: how far into `x` the best path of this many edits gets on diagonal
  // `k = i - j`. Kept for each number of edits, to walk the path back.
  const limit = Math.min(n + m, MAX_EDITS);
  const offset = limit + 1;
  const reach = new Int32Array(2 * limit + 3);
  const steps: Int32Array[] = [];
  const end = () => {
    for (let edits = 0; edits <= limit; edits++) {
      steps.push(reach.slice(offset - edits - 1, offset + edits + 2));
      for (let k = -edits; k <= edits; k += 2) {
        const down = k === -edits || (k !== edits && reach[offset + k - 1] < reach[offset + k + 1]);
        let i = down ? reach[offset + k + 1] : reach[offset + k - 1] + 1;
        while (i < n && i - k < m && x[i] === y[i - k]) i++;
        reach[offset + k] = i;
        if (i >= n && i - k >= m) return edits;
      }
    }
    return null;
  };
  const found = end();
  if (found === null) return null;

  const pairs: [number, number][] = [];
  let [i, j] = [n, m];
  for (let edits = found; edits >= 0; edits--) {
    // `steps[edits]` is `reach` before this round, from diagonal `-edits - 1` on.
    const before = (k: number) => steps[edits][k + edits + 1];
    const k = i - j;
    const down = k === -edits || (k !== edits && before(k - 1) < before(k + 1));
    const from = edits === 0 ? 0 : down ? before(k + 1) : before(k - 1) + 1;
    while (i > from && j > from - k) pairs.push([atA[--i], atB[--j]]);
    if (edits === 0) break;
    i = down ? from : from - 1;
    j = i - (down ? k + 1 : k - 1);
  }
  return pairs.reverse();
}

/** The rows, up to `MAX_ROWS` of them. */
class Rows {
  readonly list: DiffLine[] = [];
  /** How many of them are added or removed lines. */
  changes = 0;

  private push(row: DiffLine): boolean {
    if (this.list.length >= MAX_ROWS) return false;
    this.list.push(row);
    return true;
  }

  /** Lines `from` to `to` of `lines`, which both texts have: the first `head` and the last `tail`
   * of them, and a gap for the rest. */
  same(lines: readonly string[], from: number, to: number, head: number, tail: number): void {
    const rest = to - from - head - tail;
    const gap = rest >= SMALLEST_GAP;
    const show = (start: number, end: number) => {
      for (let at = start; at < end; at++)
        if (!this.push({ kind: "unchanged", text: cut(lines[at], 0) })) return;
    };
    if (!gap) return show(from, to);
    show(from, from + head);
    this.push({ kind: "gap", count: rest });
    show(to - tail, to);
  }

  /** A stretch of `removed` lines with the `added` ones in their place. A line is measured against
   * the one that takes its place: the spaces show where they are all that differs, and a long one
   * is cut to where the difference starts. */
  changed(removed: readonly string[], added: readonly string[]): void {
    const side = (
      kind: "added" | "removed",
      lines: readonly string[],
      other: readonly string[],
    ) => {
      for (const [at, line] of lines.entries()) {
        const facing = other[at];
        const same = facing === undefined ? 0 : sharedStart(line, facing);
        const text = cut(line, same);
        const spaces = facing !== undefined && bare(line) === bare(facing);
        if (!this.push({ kind, text: spaces ? visible(text) : text })) return;
        this.changes++;
      }
    };
    side("removed", removed, added);
    side("added", added, removed);
  }
}

function sharedStart(a: string, b: string): number {
  // Only a cut needs it.
  if (a.length <= LONG_LINE && b.length <= LONG_LINE) return 0;
  let at = 0;
  while (at < a.length && at < b.length && a[at] === b[at]) at++;
  return at;
}

const isLowSurrogate = (text: string, at: number) => /[\uDC00-\uDFFF]/.test(text[at] ?? "");

/** At most `LONG_LINE` characters of `line`, with a little of what is ahead of `from`. */
function cut(line: string, from: number): string {
  if (line.length <= LONG_LINE) return line;
  let start = Math.max(0, Math.min(from - LEAD, line.length - LONG_LINE));
  let end = start + LONG_LINE;
  // Not through the middle of an emoji.
  if (isLowSurrogate(line, start)) start--;
  if (isLowSurrogate(line, end)) end--;
  return `${start > 0 ? "…" : ""}${line.slice(start, end)}${end < line.length ? "…" : ""}`;
}

const visible = (text: string) => text.replaceAll(" ", "·").replaceAll("\t", "→");
