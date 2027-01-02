import { describe, expect, it } from "vitest";

import { diffLines, LONG_LINE, MAX_EDITS, MAX_ROWS, type DiffLine } from "./line-diff";

const MARK = { added: "+", removed: "-", unchanged: " " } as const;

/** The rows as `diff` prints them; a gap as how many lines it stands for. */
function print(rows: readonly DiffLine[]): string[] {
  return rows.map((row) => ("count" in row ? `… ${row.count}` : `${MARK[row.kind]}${row.text}`));
}
const lines = (count: number, name = "줄") =>
  Array.from({ length: count }, (_, i) => `${name} ${i}`).join("\n");

/** Applies the rows to `from`, when no line was left out: what they say `to` is. */
function applied(rows: readonly DiffLine[]): string {
  return rows
    .flatMap((row) => ("count" in row || row.kind === "removed" ? [] : [row.text]))
    .join("\n");
}

describe("diffLines", () => {
  it("names the lines that go and the ones that come, going first, with two lines round them", () => {
    const from = lines(12);
    const diff = diffLines(from, from.replace("줄 5\n", "새 줄\n"));
    expect(print(diff.rows)).toEqual([
      "… 3",
      " 줄 3",
      " 줄 4",
      "-줄 5",
      "+새 줄",
      " 줄 6",
      " 줄 7",
      "… 4",
    ]);
    expect([diff.added, diff.removed]).toEqual([1, 1]);
  });

  it("does not stand one or two lines for a gap", () => {
    expect(print(diffLines("a\nb\nc\nd", "a\nb\nc\nX").rows)).toEqual([
      " a",
      " b",
      " c",
      "-d",
      "+X",
    ]);
  });

  it("is empty for the same text, two empty ones included", () => {
    for (const text of ["", "\n", "가\n나", "끝\n"]) {
      const diff = diffLines(text, text);
      expect(diff.rows).toEqual([]);
      expect([diff.added, diff.removed]).toEqual([0, 0]);
    }
  });

  it("counts an empty text as no line, and the empty last line the editor numbers as one", () => {
    expect(print(diffLines("", "가\n나").rows)).toEqual(["+가", "+나"]);
    expect(print(diffLines("가\n나", "").rows)).toEqual(["-가", "-나"]);
    expect(print(diffLines("가", "가\n").rows)).toEqual([" 가", "+"]);
    expect(print(diffLines("가\n\n", "가").rows)).toEqual([" 가", "-", "-"]);
  });

  it("shows the spaces of lines that differ in nothing else", () => {
    const diff = diffLines("할 일 \n\t들여쓰기\n같음", "할 일\n  들여쓰기\n같음");
    expect(print(diff.rows)).toEqual(["-할·일·", "-→들여쓰기", "+할·일", "+··들여쓰기", " 같음"]);
    expect(diff.spacesOnly).toBe(true);
    expect(diffLines("가 \n나", "가\n다").spacesOnly).toBe(false);
    expect(diffLines("가", "가\n\n").spacesOnly).toBe(true);
  });

  it("finds the shortest way between lines that repeat", () => {
    const from = "a\nb\nc\na\nb\nb\na";
    const to = "c\nb\na\nb\na\nc";
    const diff = diffLines(from, to);
    expect(diff.added + diff.removed).toBe(5);
    expect(applied(diff.rows)).toBe(to);
  });

  it("says the same of random texts as a table of every pair of lines", () => {
    // A small alphabet, so lines repeat; the seed is fixed.
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 300; round++) {
      const text = () => Array.from({ length: random(12) }, () => "abcd"[random(4)]);
      const [a, b] = [text(), text()];
      const common = a.reduce<number[][]>(
        (table, x, i) => {
          table.push(
            b.reduce(
              (row, y, j) => [
                ...row,
                x === y ? table[i][j] + 1 : Math.max(table[i][j + 1], row[j]),
              ],
              [0],
            ),
          );
          return table;
        },
        [Array.from({ length: b.length + 1 }, () => 0)],
      );
      const same = common[a.length][b.length];
      const diff = diffLines(a.join("\n"), b.join("\n"), { around: Infinity });
      expect([diff.removed, diff.added]).toEqual([a.length - same, b.length - same]);
      if (diff.rows.length > 0) expect(applied(diff.rows)).toBe(b.join("\n"));
    }
  });

  it("cuts a long line to the part that differs", () => {
    const head = "가".repeat(LONG_LINE * 3);
    const diff = diffLines(`${head}끝`, `${head}다른 끝`);
    const [removed, added] = diff.rows.map((row) => ("count" in row ? "" : row.text));
    expect(removed.length).toBeLessThan(LONG_LINE + 20);
    expect(removed.startsWith("…")).toBe(true);
    expect(removed.endsWith("가끝")).toBe(true);
    expect(added.endsWith("가다른 끝")).toBe(true);
    // One that stays the same is cut at its end.
    const kept = diffLines(`${head}\n가`, `${head}\n나`).rows[0];
    expect("text" in kept && kept.text.length).toBeLessThan(LONG_LINE + 20);
    expect("text" in kept && kept.text.endsWith("…")).toBe(true);
  });

  it("takes what differs as a whole when it is too much to go through, and says so", () => {
    const count = MAX_EDITS + 10;
    // The other way round: every line is in both, and next to none in its order.
    const turned = (text: string) => text.split("\n").reverse().join("\n");
    const diff = diffLines(`머리\n${lines(count)}\n꼬리`, `머리\n${turned(lines(count))}\n꼬리`);
    expect(diff.whole).toBe(true);
    expect([diff.added, diff.removed]).toEqual([count, count]);
    expect(diffLines(lines(50), turned(lines(50))).whole).toBe(false);
    // Lines the other text has nowhere cost nothing.
    const rewritten = diffLines(`머리\n${lines(count, "옛")}`, `머리\n${lines(count, "새")}`);
    expect(rewritten.whole).toBe(false);
    expect([rewritten.added, rewritten.removed]).toEqual([count, count]);
  });

  it("leaves out the rows past `MAX_ROWS`, and says how many changed lines they held", () => {
    const from = lines(MAX_ROWS * 2);
    const diff = diffLines(from, "");
    expect(diff.rows).toHaveLength(MAX_ROWS);
    expect(diff.removed).toBe(MAX_ROWS * 2);
    expect(diff.hidden).toBe(MAX_ROWS);
    expect(diffLines("a", "b").hidden).toBe(0);
  });

  it("goes through a big memo with a few changes at once", () => {
    const from = lines(200_000);
    const to = from.replace("줄 100\n", "새 줄\n").replace("줄 199000\n", "");
    const started = performance.now();
    const diff = diffLines(from, to);
    expect([diff.added, diff.removed]).toEqual([1, 2]);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
