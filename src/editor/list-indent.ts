import { ensureSyntaxTree, indentUnit } from "@codemirror/language";
import type { ChangeSpec, EditorState, Line } from "@codemirror/state";
import type { Command } from "@codemirror/view";
import { countColumn } from "@codemirror/state";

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

/** The items the selection touches, without those whose ancestor is there too (they move with
 * it). Null when the first range's first line is not a list item. */
function targetItems(state: EditorState): SyntaxNode[] | null {
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS);
  if (!tree) return null;
  const items: SyntaxNode[] = [];
  let first = true;
  for (const range of state.selection.ranges) {
    const start = state.doc.lineAt(range.from);
    let end = state.doc.lineAt(range.to);
    // A selection ending at a line's start leaves that line out, as indentMore does.
    if (!range.empty && range.to === end.from && end.number > start.number) {
      end = state.doc.line(end.number - 1);
    }
    for (let n = start.number; n <= end.number; n++) {
      const item = itemAt(tree, state.doc.line(n));
      if (first && !item) return null;
      first = false;
      if (item && !items.some((other) => other.from === item.from && other.to === item.to)) {
        items.push(item);
      }
    }
  }
  return items.filter(
    (item) =>
      !items.some((other) => other !== item && other.from < item.from && item.to <= other.to),
  );
}

function indentColumn(state: EditorState, line: Line): number {
  return countColumn(line.text, state.tabSize, /^\s*/.exec(line.text)![0].length);
}

/** The column the item's text starts at: after its marker and the spaces that follow it, or one
 * past the marker when those spaces are none, five or more, or the rest of the line (CommonMark). */
function contentColumn(state: EditorState, item: SyntaxNode): number {
  const line = state.doc.lineAt(item.from);
  const mark = item.getChild("ListMark")!;
  const markEnd = mark.to - line.from;
  const markColumn = countColumn(line.text, state.tabSize, markEnd);
  const spaces = /^ */.exec(line.text.slice(markEnd))![0].length;
  const blank = markEnd + spaces === line.text.length;
  return markColumn + (spaces === 0 || spaces >= 5 || blank ? 1 : spaces);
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

/** Tab: each list item at a cursor goes under the item before it. False off a list item. */
export const listIndent: Command = (view) => {
  const { state } = view;
  const items = targetItems(state);
  if (!items) return false;
  const changes: ChangeSpec[] = [];
  const unit = state.facet(indentUnit);
  for (const item of items) {
    const own = indentColumn(state, state.doc.lineAt(item.from));
    const before = previousItem(item);
    let width = (before ? contentColumn(state, before) : contentColumn(state, item)) - own;
    if (width <= 0) width = contentColumn(state, item) - own;
    const insert = unit === "\t" ? "\t" : " ".repeat(width);
    for (const line of itemLines(state, item)) {
      if (line.text.trim() !== "") changes.push({ from: line.from, insert });
    }
  }
  view.dispatch(state.update({ changes, scrollIntoView: true, userEvent: "input.indent" }));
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

/** ⇧Tab: each list item at a cursor goes out to its parent item's column; a top-level item stays.
 * False off a list item. */
export const listOutdent: Command = (view) => {
  const { state } = view;
  const items = targetItems(state);
  if (!items) return false;
  const changes: ChangeSpec[] = [];
  for (const item of items) {
    const parent = parentItem(item);
    if (!parent) continue;
    const columns =
      indentColumn(state, state.doc.lineAt(item.from)) -
      indentColumn(state, state.doc.lineAt(parent.from));
    if (columns <= 0) continue;
    for (const line of itemLines(state, item)) {
      const change = dedent(state, line, columns);
      if (change) changes.push(change);
    }
  }
  if (changes.length > 0) {
    view.dispatch(state.update({ changes, scrollIntoView: true, userEvent: "delete.dedent" }));
  }
  return true;
};
