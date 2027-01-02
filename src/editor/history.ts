import { history, historyField, isolateHistory } from "@codemirror/commands";
import {
  Compartment,
  type EditorState,
  type Extension,
  type StateEffect,
  type Text,
} from "@codemirror/state";

import { restoreSelection, type SelectionJSON } from "../core/session";

const historySlot = new Compartment();

/** ⌘Z's history, which `historyThrough` can replace. */
export function undoHistory(): Extension {
  return historySlot.of(history());
}

/** The effect that gives a state the history `from` would have after its whole text had become each
 * of `texts` in turn: every one a step of its own, which typing just before or after does not join,
 * and none for a text that is there already. The state it is for shows the last of them. Only the
 * history is replaced, so that state may be a new one (a file's text, with the extensions made for
 * it) or `from` itself, whose text, folds and scroll stay as they are. */
export function historyThrough(from: EditorState, texts: readonly Text[]): StateEffect<unknown> {
  const selection = from.selection.toJSON() as SelectionJSON;
  let state = from;
  for (const text of texts) {
    if (text.eq(state.doc)) continue;
    state = state.update({
      changes: { from: 0, to: state.doc.length, insert: text },
      selection: restoreSelection(selection, text),
      annotations: isolateHistory.of("full"),
    }).state;
  }
  const steps = state.field(historyField);
  return historySlot.reconfigure([history(), historyField.init(() => steps)]);
}
