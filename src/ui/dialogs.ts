import type { LanguageInfo } from "../backend/types";
import { h } from "./dom";

/** The modals open now, the last one on top — the keys are its alone — each with what had the
 * focus as it opened and its place (`opened`) among them and `guests`. */
const openModals: { backdrop: HTMLElement; opener: Element | null; place: number }[] = [];
/** The dialogs React draws (`holdWindow`), the last one on top. Each takes the keys when a dialog
 * over it closes with nothing to give them back to. */
const guests: { takeKeys(): void; place: number }[] = [];
/** Counts the dialogs opened, of either kind: the one with the higher place is over the other. */
let opened = 0;
const topPlace = (list: readonly { place: number }[]) => list[list.length - 1]?.place ?? 0;
/** What a modal put out of reach, to give back; what was inert already (a collapsed sidebar)
 * is not in it and stays inert. */
const heldOff = new Set<HTMLElement>();
let titles = 0;
/** Where the keys go when a closed dialog has nowhere to give them back to — set by the app. */
let keysHome: (() => void) | null = null;

/** `home` takes the keys when a dialog closes with nothing to give them back to: nothing had them
 * as it opened (a press on a button takes them off whatever had them, in WebKit), or what had them
 * has left the page or gone inert since. A dialog still open under it takes them first. */
export function giveKeysHomeWith(home: () => void): void {
  keysHome = home;
}

/** Whether a dialog has the window: until it is answered, nothing behind it takes a key, a click
 * or a menu command. */
export function modalOpen(): boolean {
  return openModals.length > 0 || guests.length > 0;
}

/** A dialog drawn by a React part has the window from now (`modalOpen`), until the returned function
 * is called, once it is off the page: the keys go back to where they were, as a modal's do. What is
 * behind it the dialog makes inert itself. */
export function holdWindow({ takeKeys }: { takeKeys(): void }): () => void {
  const opener = document.activeElement;
  const guest = { takeKeys, place: ++opened };
  guests.push(guest);
  return () => {
    guests.splice(guests.indexOf(guest), 1);
    // A modal opened over it keeps the keys, and gives them back to where these would have gone.
    const over = openModals.filter((each) => each.place > guest.place);
    const orphan = over.find((each) => !each.opener?.isConnected);
    if (orphan) orphan.opener = opener;
    if (over.length === 0) giveKeysBack(opener);
  };
}

/** Everything in the window but the top modal is inert — the page, and a modal under another. */
function holdOffTheRest(): void {
  const top = openModals[openModals.length - 1]?.backdrop;
  for (const each of document.body.children) {
    if (!(each instanceof HTMLElement)) continue;
    const off = top !== undefined && each !== top;
    if (off && !each.inert) {
      each.inert = true;
      heldOff.add(each);
    } else if (!off && heldOff.delete(each)) each.inert = false;
  }
}

/** Gives the keys back to `opener` when it can still take them; else to the dialog left on top,
 * else to `keysHome`. */
function giveKeysBack(opener: Element | null): void {
  if (opener instanceof HTMLElement && opener !== document.body) {
    opener.focus({ preventScroll: true });
    // Not taken when it has left the page or is inert now.
    if (document.activeElement === opener) return;
  }
  if (topPlace(guests) > topPlace(openModals)) return guests[guests.length - 1].takeKeys();
  const under = openModals[openModals.length - 1]?.backdrop;
  if (!under) return keysHome?.();
  const dialog = under.firstElementChild;
  if (!(dialog instanceof HTMLElement)) return;
  const first = stops(dialog)[0];
  if (first) return first.focus();
  dialog.tabIndex = -1;
  dialog.focus();
}

/** The controls of `dialog` the keys can go to, in order. */
function stops(dialog: HTMLElement): HTMLElement[] {
  const all = dialog.querySelectorAll<HTMLElement>(
    "input, select, textarea, button, summary, a[href], [tabindex]",
  );
  return [...all].filter(
    (each) => each.tabIndex >= 0 && !each.matches(":disabled") && each.getClientRects().length > 0,
  );
}

/** A modal over the window. Resolves with what `build` passes to `close`, or `null` on Escape.
 * The dialog is named by its own `aria-labelledby`, else by its first heading or paragraph. The
 * element marked `data-autofocus` takes the focus, else the first input or primary button, else
 * the dialog itself. While it is open the rest of the window is inert, and Tab past its last
 * control comes round to its first; closed, the focus is back where it was (`giveKeysHomeWith`
 * says where it goes when that is gone).
 * While `holdEscape` says so, Escape on top does nothing: the dialog is in the middle of
 * something that cannot be called off. */
export function modal<T>(
  build: (close: (value: T | null) => void) => HTMLElement,
  options: { holdEscape?: () => boolean } = {},
): Promise<T | null> {
  return new Promise((resolve) => {
    const backdrop = h("div", { class: "modal-backdrop" });
    // Over a React dialog it is not to be made inert, nor the keys taken back from it.
    if (guests.length > 0) backdrop.dataset.reactAriaTopLayer = "true";
    const self = { backdrop, opener: document.activeElement, place: ++opened };
    const onTop = () => openModals[openModals.length - 1] === self && self.place > topPlace(guests);
    const close = (value: T | null) => {
      document.removeEventListener("keydown", onKey, true);
      const at = openModals.indexOf(self);
      if (at >= 0) {
        openModals.splice(at, 1);
        const over = openModals[at];
        backdrop.remove();
        heldOff.delete(backdrop);
        holdOffTheRest();
        // Closed from under another modal, the keys are that one's to keep; opened from this
        // one, it gives them back to where this one would have.
        if (over) {
          if (backdrop.contains(over.opener)) over.opener = self.opener;
        } else giveKeysBack(self.opener);
      }
      resolve(value);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!onTop()) return;
      if (event.key === "Tab") {
        // WebKit decides which controls Tab stops at (the system's keyboard navigation setting);
        // only a Tab that left the dialog is brought back, after it has moved the focus.
        const back = event.shiftKey;
        setTimeout(() => {
          if (!onTop() || backdrop.contains(document.activeElement)) return;
          const inside = stops(dialog);
          (back ? inside[inside.length - 1] : inside[0])?.focus();
        });
        return;
      }
      if (event.key !== "Escape" || isCompositionKey(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!options.holdEscape?.()) close(null);
    };
    const dialog = build(close);
    dialog.setAttribute("aria-modal", "true");
    const title = dialog.hasAttribute("aria-labelledby") ? null : namingText(dialog);
    if (title) {
      title.id ||= `modal-title-${++titles}`;
      dialog.setAttribute("aria-labelledby", title.id);
    }
    backdrop.append(dialog);
    openModals.push(self);
    document.addEventListener("keydown", onKey, true);
    document.body.append(backdrop);
    holdOffTheRest();
    (
      backdrop.querySelector<HTMLElement>("[data-autofocus]") ??
      backdrop.querySelector<HTMLElement>("input, button.primary")
    )?.focus();
    // Nothing took it (the one primary button is off): the keys still leave the page behind.
    if (!backdrop.contains(document.activeElement)) {
      dialog.tabIndex = -1;
      dialog.focus();
    }
  });
}

/** The first heading or paragraph with text in it: an empty one would leave the dialog unnamed. */
export function namingText<T extends { textContent: string | null }>(dialog: {
  querySelectorAll(selector: string): Iterable<T>;
}): T | undefined {
  return [...dialog.querySelectorAll("h1, p")].find((each) => each.textContent?.trim());
}

/** A key that belongs to an IME composition. WebKit sends the Enter that finishes a Korean syllable
 * (and the Escape that cancels one) after `compositionend`, with `isComposing` already false but
 * `keyCode` 229. Taking it as a submit would submit the name without its last syllable. */
export function isCompositionKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

export function isSubmitEnter(event: KeyboardEvent): boolean {
  return event.key === "Enter" && !isCompositionKey(event);
}

function button(label: string, onClick: () => void, className = ""): HTMLButtonElement {
  const b = h("button", { textContent: label, class: className });
  b.addEventListener("click", onClick);
  return b;
}

export type UnsavedChoice = "save" | "discard" | "cancel";

/** The questions every screen asks. */
export interface Questions {
  /** A yes/no question; Escape and 「취소」 answer false. With `tone` "danger" the yes is for
   * something that cannot be undone, and 「취소」 takes the focus, so a stray Enter keeps what is
   * there. `detail` is what the yes takes away, under the question. */
  confirm(message: string, okLabel: string, tone?: "danger", detail?: string): Promise<boolean>;
  askUnsaved(name: string): Promise<UnsavedChoice>;
  /** A name typed, or null when it is called off. The part before the extension is selected. */
  promptText(message: string, initial: string, okLabel: string): Promise<string | null>;
}

async function plainConfirm(
  message: string,
  okLabel: string,
  tone?: "danger",
  detail?: string,
): Promise<boolean> {
  const answer = await modal<boolean>((close) => {
    const cancel = button("취소", () => close(false));
    if (tone === "danger") cancel.dataset.autofocus = "";
    return h(
      "div",
      { class: "modal confirm", role: "dialog" },
      h("p", { textContent: message }),
      detail ? h("p", { class: "modal-note", textContent: detail }) : null,
      h(
        "div",
        { class: "modal-buttons" },
        cancel,
        button(okLabel, () => close(true), tone ?? "primary"),
      ),
    );
  });
  return answer ?? false;
}

async function plainAskUnsaved(name: string): Promise<UnsavedChoice> {
  const choice = await modal<UnsavedChoice>((close) =>
    h(
      "div",
      { class: "modal", role: "dialog" },
      h("p", { textContent: `‘${name}’의 변경 사항을 저장할까요?` }),
      h("p", { class: "modal-note", textContent: "저장하지 않으면 변경 사항이 사라집니다." }),
      h(
        "div",
        { class: "modal-buttons" },
        button("변경 사항 버리기", () => close("discard"), "danger"),
        button("취소", () => close("cancel")),
        button("저장", () => close("save"), "primary"),
      ),
    ),
  );
  return choice ?? "cancel";
}

function plainPromptText(
  message: string,
  initial: string,
  okLabel: string,
): Promise<string | null> {
  return modal<string>((close) => {
    const input = h("input", { value: initial });
    input.spellcheck = false;
    input.addEventListener("keydown", (event) => {
      if (!isSubmitEnter(event)) return;
      event.preventDefault();
      close(input.value);
    });
    // Select the name without its extension, the part people usually change.
    queueMicrotask(() => {
      const dot = initial.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : initial.length);
    });
    return h(
      "div",
      { class: "modal", role: "dialog" },
      h("p", { textContent: message }),
      input,
      h(
        "div",
        { class: "modal-buttons" },
        button("취소", () => close(null)),
        button(okLabel, () => close(input.value), "primary"),
      ),
    );
  });
}

export const PLAIN_QUESTIONS: Questions = {
  confirm: plainConfirm,
  askUnsaved: plainAskUnsaved,
  promptText: plainPromptText,
};
let questions = PLAIN_QUESTIONS;

/** `drawn` asks from now on (`src/ui-react/questions.tsx`). */
export function askWith(drawn: Questions): void {
  questions = drawn;
}

export const confirm: Questions["confirm"] = (...asked) => questions.confirm(...asked);
export const askUnsaved: Questions["askUnsaved"] = (name) => questions.askUnsaved(name);
export const promptText: Questions["promptText"] = (...asked) => questions.promptText(...asked);

/** Numbers the language pickers: the rows' element IDs are the page's alone. */
let pickers = 0;

/** The status bar's language picker: a filter over ids and display names, the current language
 * in bold. One row is marked, for Enter to take and ↑↓ to move (list keyboard spec 「언어
 * 고르기」): the first language shown, or with no filter the current language — or none (the
 * first of the full list is not a choice the user made). */
export function pickLanguage(
  languages: LanguageInfo[],
  currentId: string | null,
): Promise<LanguageInfo | null> {
  return modal<LanguageInfo>((close) => {
    const input = h("input", { placeholder: "언어 검색" });
    input.spellcheck = false;
    const listId = `language-list-${++pickers}`;
    const list = h("ul", { class: "picker-list", id: listId });
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "언어");
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-label", "언어 검색");
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", listId);
    let shown = languages;
    let marked = -1;
    const mark = (at: number) => {
      marked = at;
      list.childNodes.forEach((li, index) => {
        if (!(li instanceof HTMLElement)) return;
        li.setAttribute("aria-selected", String(index === at));
        if (index === at) li.scrollIntoView?.({ block: "nearest" });
      });
      if (at >= 0) input.setAttribute("aria-activedescendant", `${listId}-${at}`);
      else input.removeAttribute("aria-activedescendant");
    };
    const render = () => {
      const query = input.value.trim().toLocaleLowerCase();
      shown = languages.filter(
        (l) => !query || [l.id, ...l.aliases].some((n) => n.toLocaleLowerCase().includes(query)),
      );
      list.replaceChildren(
        ...shown.map((lang, index) => {
          const li = h("li", {
            textContent: lang.aliases[0] ?? lang.id,
            class: lang.id === currentId ? "current" : "",
            id: `${listId}-${index}`,
          });
          li.setAttribute("role", "option");
          // The field keeps the keys while a row is pressed.
          li.addEventListener("mousedown", (event) => event.preventDefault());
          li.addEventListener("click", () => close(lang));
          return li;
        }),
      );
      mark(query ? Math.min(0, shown.length - 1) : shown.findIndex((l) => l.id === currentId));
    };
    input.addEventListener("input", render);
    input.addEventListener("keydown", (event) => {
      if (isSubmitEnter(event)) {
        event.preventDefault();
        if (shown[marked]) close(shown[marked]);
        return;
      }
      if (isCompositionKey(event) || event.metaKey || event.altKey || event.ctrlKey) return;
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      if (shown.length === 0) return;
      const by = event.key === "ArrowDown" ? 1 : -1;
      mark(Math.max(0, Math.min(marked < 0 ? 0 : marked + by, shown.length - 1)));
    });
    render();
    return h(
      "div",
      { class: "modal picker", role: "dialog" },
      h("p", { textContent: "언어" }),
      input,
      list,
    );
  });
}
