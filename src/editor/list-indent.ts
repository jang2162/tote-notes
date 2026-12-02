import { ensureSyntaxTree, getIndentUnit, indentString, indentUnit } from "@codemirror/language";
import type { ChangeSpec, EditorState, Line, SelectionRange } from "@codemirror/state";
import type { Command } from "@codemirror/view";
import { countColumn, EditorSelection } from "@codemirror/state";

// Tab and ⇧Tab on a Markdown list item move the item a level deeper or shallower, a level being
// the new parent's marker width so the preview nests it too (list Tab indent spec).

/** How long the commands wait for the parser on a long document before leaving Tab to the
 * default. */
const PARSE_BUDGET_MS = 50;

type Tree = NonNullable<ReturnType<typeof ensureSyntaxTree>>;
/** Lezer's node type, named through CodeMirror so @lezer/common need not be a dependency. */
type SyntaxNode = ReturnType<Tree["resolveInner"]>;

/** The list item a line belongs to, or null when the line is not a list item's (or is code). */
function itemAt(tree: Tree, line: Line) {
  const lead = /^\s*/.exec(line.text)![0].length;
  for (
    let node: SyntaxNode | null = tree.resolveInner(line.from + lead, 1);
    node;
    node = node.parent
  ) {
    const name = node.type.name;
    if (name === "FencedCode" || name === "CodeBlock" || name === "Blockquote") return null;
    if (name === "ListItem") return node;
  }
  return null;
}

/** The lines a range covers, as indentMore counts them: a selection ending at a line's start
 * leaves that line out. */
function rangeLines(state: EditorState, range: SelectionRange): Line[] {
  const start = state.doc.lineAt(range.from);
  let end = state.doc.lineAt(range.to);
  if (!range.empty && range.to === end.from && end.number > start.number) {
    end = state.doc.line(end.number - 1);
  }
  const lines = [];
  for (let n = start.number; n <= end.number; n++) lines.push(state.doc.line(n));
  return lines;
}

/** What Tab acts on: the list items the selection touches, without those whose ancestor is there
 * too (they move with it), and the ranges whose first line is not a list item's, which get the
 * plain Tab. Null when the first range's first line is not a list item. */
function targets(state: EditorState): { items: SyntaxNode[]; plain: SelectionRange[] } | null {
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS);
  if (!tree) return null;
  const items: SyntaxNode[] = [];
  const plain: SelectionRange[] = [];
  for (const range of state.selection.ranges) {
    const lines = rangeLines(state, range);
    if (!itemAt(tree, lines[0]!)) {
      if (range === state.selection.ranges[0]) return null;
      plain.push(range);
      continue;
    }
    for (const line of lines) {
      const item = itemAt(tree, line);
      if (item && !items.some((other) => other.from === item.from && other.to === item.to)) {
        items.push(item);
      }
    }
  }
  return {
    items: items.filter(
      (item) =>
        !items.some((other) => other !== item && other.from < item.from && item.to <= other.to),
    ),
    plain,
  };
}

function indentColumn(state: EditorState, line: Line): number {
  return countColumn(line.text, state.tabSize, /^\s*/.exec(line.text)![0].length);
}

/** The column the item's text starts at: after its marker and the whitespace that follows it, or
 * one past the marker when that whitespace is none, five columns or more, or the rest of the line
 * (CommonMark). A tab there counts to the next tab stop. */
function contentColumn(state: EditorState, item: SyntaxNode): number {
  const line = state.doc.lineAt(item.from);
  const mark = item.getChild("ListMark")!;
  const markEnd = mark.to - line.from;
  const markColumn = countColumn(line.text, state.tabSize, markEnd);
  const gapEnd = markEnd + /^[ \t]*/.exec(line.text.slice(markEnd))![0].length;
  const gap = countColumn(line.text, state.tabSize, gapEnd) - markColumn;
  const blank = gapEnd === line.text.length;
  return markColumn + (gap === 0 || gap >= 5 || blank ? 1 : gap);
}

/** The item's lines: its first through the one its last child ends on. */
function itemLines(state: EditorState, item: SyntaxNode): Line[] {
  const first = state.doc.lineAt(item.from);
  let last = state.doc.lineAt(item.to);
  if (item.to === last.from && last.number > first.number) last = state.doc.line(last.number - 1);
  const lines = [];
  for (let n = first.number; n <= last.number; n++) lines.push(state.doc.line(n));
  return lines;
}

function previousItem(item: SyntaxNode): SyntaxNode | null {
  let node = item.prevSibling;
  while (node && node.type.name !== "ListItem") node = node.prevSibling;
  return node;
}

function parentItem(item: SyntaxNode): SyntaxNode | null {
  const parent = item.parent?.parent;
  return parent?.type.name === "ListItem" ? parent : null;
}

/** The change moving the line's indentation `width` columns deeper. With the tab setting a tab
 * goes in front when one is enough; otherwise the indentation is rewritten as tabs up to the new
 * column and spaces for the rest, so it never passes that column. */
function deepen(state: EditorState, line: Line, width: number): ChangeSpec {
  const unit = state.facet(indentUnit);
  if (unit !== "\t") return { from: line.from, insert: " ".repeat(width) };
  if (width <= state.tabSize) return { from: line.from, insert: "\t" };
  const lead = /^\s*/.exec(line.text)![0].length;
  const column = countColumn(line.text, state.tabSize, lead) + width;
  const insert =
    "\t".repeat(Math.floor(column / state.tabSize)) + " ".repeat(column % state.tabSize);
  return { from: line.from, to: line.from + lead, insert };
}

/** Tab: each list item at a cursor goes under the item before it; a cursor off a list item gets
 * an indent unit, and a selection off one has its lines indented (as insertIndent and indentMore
 * do). False when the first range is off a list item. */
export const listIndent: Command = (view) => {
  const { state } = view;
  const found = targets(state);
  if (!found) return false;
  const changes: ChangeSpec[] = [];
  const moved = new Set<number>();
  for (const item of found.items) {
    const own = indentColumn(state, state.doc.lineAt(item.from));
    const before = previousItem(item);
    let width = (before ? contentColumn(state, before) : contentColumn(state, item)) - own;
    if (width <= 0) width = contentColumn(state, item) - own;
    for (const line of itemLines(state, item)) {
      moved.add(line.number);
      if (line.text.trim() !== "") changes.push(deepen(state, line, width));
    }
  }
  const unit = state.facet(indentUnit);
  for (const range of found.plain) {
    if (range.empty) {
      changes.push({ from: range.head, insert: unit });
      continue;
    }
    for (const line of rangeLines(state, range)) {
      if (moved.has(line.number)) continue;
      moved.add(line.number);
      changes.push({ from: line.from, insert: unit });
    }
  }
  const changeSet = state.changes(changes);
  // A plain range ends up after the indentation it got, as insertIndent and indentMore leave it.
  const selection = EditorSelection.create(
    state.selection.ranges.map((range) => {
      const assoc = found.plain.includes(range) ? 1 : -1;
      return EditorSelection.range(
        changeSet.mapPos(range.anchor, assoc),
        changeSet.mapPos(range.head, assoc),
      );
    }),
    state.selection.mainIndex,
  );
  view.dispatch(
    state.update({
      changes: changeSet,
      selection,
      scrollIntoView: true,
      userEvent: "input.indent",
    }),
  );
  return true;
};

/** The change taking `columns` columns of indentation off the line's front, a tab counting to
 * the next tab stop; spaces make up a tab that took off too much. */
function dedent(state: EditorState, line: Line, columns: number): ChangeSpec | null {
  let column = 0;
  let at = 0;
  while (column < columns && at < line.text.length) {
    const ch = line.text[at];
    if (ch === " ") column++;
    else if (ch === "\t") column += state.tabSize - (column % state.tabSize);
    else break;
    at++;
  }
  if (at === 0) return null;
  return { from: line.from, to: line.from + at, insert: " ".repeat(Math.max(0, column - columns)) };
}

/** indentLess's change for one line: an indent unit off its front. */
function lessIndent(state: EditorState, line: Line): ChangeSpec | null {
  const space = /^\s*/.exec(line.text)![0];
  if (!space) return null;
  const insert = indentString(
    state,
    Math.max(0, countColumn(space, state.tabSize) - getIndentUnit(state)),
  );
  let keep = 0;
  while (keep < space.length && keep < insert.length && space[keep] === insert[keep]) keep++;
  return { from: line.from + keep, to: line.from + space.length, insert: insert.slice(keep) };
}

/** ⇧Tab: each list item at a cursor goes out to its parent item's column; a top-level item stays.
 * Ranges off a list item lose an indent unit from their lines (as indentLess does). False when the
 * first range is off a list item. */
export const listOutdent: Command = (view) => {
  const { state } = view;
  const found = targets(state);
  if (!found) return false;
  const changes: ChangeSpec[] = [];
  const moved = new Set<number>();
  for (const item of found.items) {
    const lines = itemLines(state, item);
    for (const line of lines) moved.add(line.number);
    const parent = parentItem(item);
    if (!parent) continue;
    const columns =
      indentColumn(state, state.doc.lineAt(item.from)) -
      indentColumn(state, state.doc.lineAt(parent.from));
    if (columns <= 0) continue;
    for (const line of lines) {
      const change = dedent(state, line, columns);
      if (change) changes.push(change);
    }
  }
  for (const range of found.plain) {
    for (const line of rangeLines(state, range)) {
      if (moved.has(line.number)) continue;
      moved.add(line.number);
      const change = lessIndent(state, line);
      if (change) changes.push(change);
    }
  }
  if (changes.length > 0) {
    view.dispatch(state.update({ changes, scrollIntoView: true, userEvent: "delete.dedent" }));
  }
  return true;
};
