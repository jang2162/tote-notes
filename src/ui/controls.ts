import { h } from "./dom";
import { strokeIcon } from "./icons";

/** A search field: what is typed is read off `input`, its events heard there. */
export interface SearchField {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
}

export interface OfferedButton {
  readonly el: HTMLElement;
  /** Whether there is anything for it to do now. */
  offer(on: boolean): void;
}

/** The controls round the app's own rows: the plain ones here, or `@develma/ui`'s
 * (src/ui-react/controls.tsx). The rows are the app's either way (react design spec 「긴 목록」). */
export interface Controls {
  /** The class of a pane that holds these controls. */
  readonly paneClass: string;
  /** A pinned row carries a mark of its own, beside the zone's name. */
  readonly marksPins: boolean;
  search(label: string): SearchField;
  sort(label: string, onPress: () => void): HTMLElement;
  back(label: string, onPress: () => void): HTMLElement;
  button(label: string, onPress: () => void): OfferedButton;
  /** What a list with nothing in it says; hidden and shown by `hidden`. */
  nothing(text: string, className: string): HTMLElement;
}

/** Arrows up and down. */
export const SORT_PATH = "M5 2v10.5M2 9.5l3 3 3-3M11 14V3.5M8 6.5l3-3 3 3";

function pressed(button: HTMLButtonElement, onPress: () => void): HTMLButtonElement {
  button.type = "button";
  button.addEventListener("click", onPress);
  return button;
}

export const PLAIN_CONTROLS: Controls = {
  paneClass: "",
  marksPins: true,
  search(label) {
    const input = h("input", { type: "search", placeholder: label, class: "memo-filter" });
    input.spellcheck = false;
    return { el: input, input };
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
  button(label, onPress) {
    const el = pressed(h("button", { class: "trash-empty", textContent: label }), onPress);
    return { el, offer: (on) => (el.disabled = !on) };
  },
  nothing: (text, className) => h("p", { class: className, textContent: text }),
};
