import type { EditorState } from "@codemirror/state";

import { CharCounter } from "../editor/char-count";
import { h } from "./dom";

/** 「줄 3, 열 5」, with how many cursors there are when there are several. */
export function positionText(state: EditorState): string {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const cursors = state.selection.ranges.length;
  return `줄 ${line.number}, 열 ${head - line.from + 1}${cursors > 1 ? ` · 커서 ${cursors}개` : ""}`;
}

export class StatusBar {
  private readonly message = h("span", { class: "status-message" });
  private readonly position = h("span", { class: "status-position" });
  /** Outside the `role="status"` message: a count read out at every keystroke would drown it. */
  private readonly count = h("span", { class: "status-count" });
  /** A button that opens the language picker; off where the language cannot be changed (list
   * keyboard spec 「상태 표시줄」). */
  private readonly language = h("button", {
    class: "status-language",
    type: "button",
    disabled: true,
  });
  readonly el: HTMLElement = h(
    "footer",
    { class: "statusbar" },
    this.message,
    this.position,
    this.count,
    this.language,
  );
  /** 「되돌리기」 beside the message, until the next one. The plain screen has none. */
  readonly offerUndo?: (undo: () => void) => void;
  /** The character count setting. */
  private counting = false;
  private readonly counter = new CharCounter((label) => (this.count.textContent = label ?? ""));
  /** What `setPosition` was last given, for the count once it is switched on. */
  private shown: EditorState | null = null;

  constructor() {
    // What the status bar says is read out as it changes.
    this.message.setAttribute("role", "status");
  }

  get showsError(): boolean {
    return this.message.classList.contains("error");
  }

  setMessage(text: string, tone: "normal" | "error" = "normal"): void {
    this.message.textContent = text;
    this.message.classList.toggle("error", tone === "error");
  }

  /** `edited`: the state is the shown one's text just changed, not another tab's (`CharCounter`). */
  setPosition(state: EditorState | null, { edited = false }: { edited?: boolean } = {}): void {
    this.shown = state;
    if (this.counting) this.counter.request(state, { edited });
    this.position.textContent = state ? positionText(state) : "";
  }

  /** Shows the character count of what `setPosition` is given, or stops counting. */
  setCharCount(on: boolean): void {
    if (on === this.counting) return;
    this.counting = on;
    if (on) this.counter.request(this.shown, { edited: false });
    else {
      this.counter.cancel();
      this.count.textContent = "";
    }
  }

  /** `onPick` makes the label a button that opens the language picker. */
  setLanguage(label: string, onPick?: () => void): void {
    this.language.textContent = label;
    this.language.onclick = onPick ?? null;
    this.language.disabled = !onPick;
    this.language.classList.toggle("clickable", Boolean(onPick));
    this.language.title = onPick ? "언어 변경" : "";
    if (label) this.language.setAttribute("aria-label", `언어: ${label}`);
    else this.language.removeAttribute("aria-label");
  }
}
