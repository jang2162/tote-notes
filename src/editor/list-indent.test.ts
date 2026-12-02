import { markdown } from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import { EditorSelection, EditorState, type Transaction } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { listIndent, listOutdent } from "./list-indent";

// Cursors are written `|` and selections `«…»` (not `[…]`, which task-list items use).

function parse(marked: string): { doc: string; selection: EditorSelection } {
  const ranges = [];
  let doc = "";
  let anchor = -1;
  for (const ch of marked) {
    if (ch === "|") ranges.push(EditorSelection.cursor(doc.length));
    else if (ch === "«") anchor = doc.length;
    else if (ch === "»") ranges.push(EditorSelection.range(anchor, doc.length));
    else doc += ch;
  }
  return { doc, selection: EditorSelection.create(ranges) };
}

function show(state: EditorState): string {
  const marks: [number, string][] = [];
  for (const range of state.selection.ranges) {
    if (range.empty) marks.push([range.head, "|"]);
    else marks.push([range.from, "«"], [range.to, "»"]);
  }
  let text = state.doc.toString();
  for (const [at, mark] of marks.sort((a, b) => b[0] - a[0])) {
    text = text.slice(0, at) + mark + text.slice(at);
  }
  return text;
}

function press(command: Command, marked: string, unit = "  ") {
  const { doc, selection } = parse(marked);
  let state = EditorState.create({
    doc,
    selection,
    extensions: [markdown(), indentUnit.of(unit), EditorState.allowMultipleSelections.of(true)],
  });
  const transactions: Transaction[] = [];
  const handled = command({
    state,
    dispatch: (tr: Transaction) => {
      transactions.push(tr);
      state = tr.state;
    },
  } as unknown as EditorView);
  return { handled, text: show(state), transactions };
}

const tab = (marked: string, unit?: string) => press(listIndent, marked, unit).text;
const shiftTab = (marked: string, unit?: string) => press(listOutdent, marked, unit).text;

describe("listIndent", () => {
  it("indents under the item before", () => {
    expect(tab("- a\n- b|")).toBe("- a\n  - b|");
    expect(tab("1. a\n2. b|")).toBe("1. a\n   2. b|");
    expect(tab("10. a\n11. b|")).toBe("10. a\n    11. b|");
    expect(tab("- a\n- |")).toBe("- a\n  - |");
    expect(tab("- [ ] a\n- [ ] b|")).toBe("- [ ] a\n  - [ ] b|");
    expect(tab("- a\n- b|c")).toBe("- a\n  - b|c");
  });

  it("indents the first item by its own marker", () => {
    expect(tab("1. a|")).toBe("   1. a|");
  });

  it("indents with a tab when the setting is tab", () => {
    expect(tab("- a\n- b|", "\t")).toBe("- a\n\t- b|");
  });

  it("adds tabs then spaces when one tab is short of the parent's text", () => {
    expect(tab("-    a\n-    b|", "\t")).toBe("-    a\n\t -    b|");
    expect(tab("100. a\n101. b|", "\t")).toBe("100. a\n\t 101. b|");
  });

  it("counts a tab after the marker to the next tab stop", () => {
    expect(tab("-\ta\n- b|")).toBe("-\ta\n    - b|");
  });

  it("moves the item's children with it", () => {
    expect(tab("- a\n- b|\n  - c\n  more")).toBe("- a\n  - b|\n    - c\n    more");
    expect(shiftTab("- a\n  - b|\n    - c")).toBe("- a\n- b|\n  - c");
  });

  it("multiple cursors and a selection", () => {
    expect(tab("- a\n- b|\n- c\n- d|")).toBe("- a\n  - b|\n- c\n  - d|");
    expect(tab("- a\n- «b\n- c»")).toBe("- a\n  - «b\n  - c»");
    // The child moves with its parent, once.
    expect(tab("- a\n- «b\n  - c»")).toBe("- a\n  - «b\n    - c»");
  });

  it("leaves other lines to the default", () => {
    const plain = press(listIndent, "x|");
    expect(plain.handled).toBe(false);
    expect(plain.text).toBe("x|");
    expect(press(listIndent, "«x\n- a»").handled).toBe(false);
  });

  it("gives ranges off a list item the plain Tab when the first range is on one", () => {
    // `x` is b's lazy continuation, so it moves with b.
    const result = press(listIndent, "- a\n- b|\nx\n\ny|");
    expect(result.text).toBe("- a\n  - b|\n  x\n\ny  |");
    expect(result.transactions).toHaveLength(1);
    expect(tab("- a\n- b|\n\n«x\ny»")).toBe("- a\n  - b|\n\n  «x\n  y»");
  });

  it("skips code blocks", () => {
    expect(press(listIndent, "```\n- a|\n```").handled).toBe(false);
    // A fence inside the item: the code is the item's, but Tab indents the code.
    expect(press(listIndent, "- a\n\n  ```\n  - b|\n  ```").handled).toBe(false);
    expect(press(listIndent, "- a\n\n      - b|").handled).toBe(false);
  });

  it("is one transaction", () => {
    const result = press(listIndent, "- a\n- b|\n  - c");
    expect(result.text).toBe("- a\n  - b|\n    - c");
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0]!.isUserEvent("input.indent")).toBe(true);
  });
});

describe("listOutdent", () => {
  it("outdents to the parent's column", () => {
    expect(shiftTab("- a\n  - b|")).toBe("- a\n- b|");
    expect(shiftTab("1. a\n   - b|")).toBe("1. a\n- b|");
  });

  it("outdents a tab-indented item", () => {
    expect(shiftTab("- a\n\t- b|", "\t")).toBe("- a\n- b|");
  });

  it("takes an indent unit off lines of ranges off a list item", () => {
    const result = press(listOutdent, "- a\n  - b|\n\nz\n    y|");
    expect(result.text).toBe("- a\n- b|\n\nz\n  y|");
    expect(result.transactions).toHaveLength(1);
  });

  it("does nothing to a top-level item on ⇧Tab", () => {
    const result = press(listOutdent, "- a|");
    expect(result.handled).toBe(true);
    expect(result.text).toBe("- a|");
  });

  it("is one transaction", () => {
    const result = press(listOutdent, "- a\n  - b|\n    - c");
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0]!.isUserEvent("delete.dedent")).toBe(true);
  });
});
