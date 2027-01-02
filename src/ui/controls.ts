import { h } from "./dom";
import { strokeIcon } from "./icons";

/** A search field: what is typed is read off `input`, its events heard there. */
export interface SearchField {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
}

/** On or off as the person leaves it. */
export interface Switchable {
  readonly el: HTMLElement;
  on: boolean;
}

export interface OfferedButton {
  readonly el: HTMLElement;
  /** Whether there is anything for it to do now. */
  offer(on: boolean): void;
}

export interface ShortcutButton {
  readonly el: HTMLElement;
  /** The shortcut its tooltip names: null for none, undefined while it is not read. */
  setShortcut(shortcut: string | null | undefined): void;
}

/** The controls round the app's own rows: the plain ones here, or `@develma/ui`'s
 * (src/ui-react/controls.tsx). The rows are the app's either way (react design spec 「긴 목록」). */
export interface Controls {
  /** The class of a pane that holds these controls. */
  readonly paneClass: string;
  /** A pinned row carries a mark of its own, beside the zone's name. */
  readonly marksPins: boolean;
  /** What only the new screens' panes have: when a memo was written, how long a trashed one stays,
   * and a button back from the workspace search. */
  readonly fuller?: boolean;
  search(label: string, className: string): SearchField;
  /** A field Escape does not empty. */
  text(label: string, className: string): SearchField;
  /** A small button that stays pressed: `mark` on it, `title` to say what it is. */
  toggle(mark: string, title: string, className: string, onChange: () => void): Switchable;
  check(label: string): Switchable;
  sort(label: string, onPress: () => void): HTMLElement;
  /** A button that makes a new one. The plain screens have none. */
  add?(label: string, onPress: () => void): ShortcutButton;
  back(label: string, onPress: () => void): HTMLElement;
  button(label: string, className: string, onPress: () => void): OfferedButton;
  /** What a list with nothing in it says; hidden and shown by `hidden`. */
  nothing(text: string, className: string): HTMLElement;
  /** What is in `el` is gone from the page for good. */
  destroy(el: HTMLElement): void;
}

/** Arrows up and down. */
export const SORT_PATH = "M5 2v10.5M2 9.5l3 3 3-3M11 14V3.5M8 6.5l3-3 3 3";

function field(type: "search" | "text", placeholder: string, className: string): SearchField {
  const input = h("input", { type, placeholder, class: className });
  input.spellcheck = false;
  return { el: input, input };
}

function pressed(button: HTMLButtonElement, onPress: () => void): HTMLButtonElement {
  button.type = "button";
  button.addEventListener("click", onPress);
  return button;
}

export const PLAIN_CONTROLS: Controls = {
  paneClass: "",
  marksPins: true,
  search: (label, className) => field("search", label, className),
  text: (label, className) => field("text", label, className),
  toggle(mark, title, className, onChange) {
    const el = h("button", { class: `search-toggle ${className}`, textContent: mark, title });
    const toggled = {
      el,
      get on() {
        return el.getAttribute("aria-pressed") === "true";
      },
      set on(on) {
        el.setAttribute("aria-pressed", String(on));
      },
    };
    toggled.on = false;
    pressed(el, () => {
      toggled.on = !toggled.on;
      onChange();
    });
    return toggled;
  },
  check(label) {
    const box = h("input", { type: "checkbox" });
    return {
      el: h("label", {}, box, label),
      get on() {
        return box.checked;
      },
      set on(on) {
        box.checked = on;
      },
    };
  },
  sort: (label, onPress) =>
    pressed(
      h(
        "button",
        { class: "memo-sort", ariaLabel: label, title: label },
        strokeIcon(SORT_PATH, 14),
      ),
      onPress,
    ),
  back: (label, onPress) =>
    pressed(h("button", { class: "trash-back", textContent: label }), onPress),
  button(label, className, onPress) {
    const el = pressed(h("button", { class: className, textContent: label }), onPress);
    return { el, offer: (on) => (el.disabled = !on) };
  },
  nothing: (text, className) => h("p", { class: className, textContent: text }),
  destroy() {},
};
