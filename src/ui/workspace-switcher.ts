import type { WorkspaceListItem } from "../backend/types";
import { h } from "./dom";

/** What the dot of `SwitcherItem.dot` says. */
export const OPEN_ELSEWHERE = "다른 창에서 열림";

/** One workspace in the switcher's list. */
export interface SwitcherItem {
  name: string;
  path: string;
  /** This window shows it. */
  current: boolean;
  /** A window other than this one shows it. */
  dot: boolean;
}

/** The switcher's items: the workspaces there are and not hidden, in their set order, the current
 * one marked. A name typed in Finder (decomposed) is shown composed. The current workspace is left
 * out too when it is hidden. */
export function switcherItems(list: WorkspaceListItem[], currentPath: string): SwitcherItem[] {
  return list
    .filter((item) => !item.missing && !item.hidden)
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
    .map((item) => {
      const current = item.path === currentPath;
      return {
        name: item.name.normalize("NFC"),
        path: item.path,
        current,
        dot: item.windows > (current ? 1 : 0),
      };
    });
}

/** What the switcher item at `index` shows for the ⌃ key that picks it (`switcherShortcut`):
 * 「⌃1」 – 「⌃9」, `null` past the ninth. */
export function shortcutHint(index: number): string | null {
  return Number.isInteger(index) && index >= 0 && index < 9 ? `⌃${index + 1}` : null;
}

/** The switcher item ⌃1 – ⌃9 pick, from 0; `null` for any other key. */
export function switcherShortcut(
  event: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">,
): number | null {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  const digit = /^Digit([1-9])$/.exec(event.code);
  return digit ? Number(digit[1]) - 1 : null;
}

/** The combo box at the top of the sidebar (spec 「워크스페이스 고르개」): a button with the
 * current workspace's name, and the list it opens — the workspaces, each with the ⌃ key that picks
 * it, then 「새 워크스페이스…」 and 「워크스페이스 관리…」, which opens the settings at their
 * 워크스페이스 section. The 파일 menu's 「워크스페이스 열기…」 opens this list (`open`). */
export class WorkspaceSwitcher {
  readonly el: HTMLElement = h("div", { class: "ws-switcher" });
  private readonly button = h("button", {
    type: "button",
    class: "ws-switcher-button",
    ariaHasPopup: "listbox",
    ariaExpanded: "false",
  });
  private readonly list = h("div", {
    class: "ws-switcher-list",
    role: "listbox",
    tabIndex: -1,
  });
  private items: SwitcherItem[] = [];
  /** The entries the arrow keys walk: the options, then the two commands. */
  private entries: HTMLElement[] = [];
  private highlighted = -1;
  /** Where the keys were before the list opened; the list gives them back. */
  private restoreTo: HTMLElement | null = null;

  constructor(
    private readonly actions: { pick(item: SwitcherItem): void; create(): void; manage(): void },
  ) {
    this.list.hidden = true;
    this.el.append(this.button, this.list);
    // The keys stay where they were: a switch that is called off gives them back there.
    this.el.addEventListener("mousedown", (event) => event.preventDefault());
    // The keys went elsewhere (a menu action put them in an editor): the list is no use to them, and
    // they are not taken back. A window going inactive that blurs the list moves them nowhere (no
    // element takes them): they go back to where they were, for when the window returns. WKWebView
    // does not blur the list then: `onBlur`.
    this.list.addEventListener("focusout", (event) =>
      this.close(event.relatedTarget === null && !document.hasFocus()),
    );
    this.button.addEventListener("click", () => (this.isOpen ? this.close() : this.open()));
  }

  get isOpen(): boolean {
    return !this.list.hidden;
  }

  /** `currentName` goes on the button: the current workspace may be hidden, and so not in `items`. */
  render(items: SwitcherItem[], currentName: string): void {
    this.items = items;
    this.button.replaceChildren(
      h("span", { class: "ws-switcher-name" }, currentName),
      h("span", { class: "ws-switcher-caret" }, "▾"),
    );
    this.button.title = currentName;
    const options = items.map((item, index) => {
      const hint = shortcutHint(index);
      const option = h(
        "div",
        {
          class: item.current ? "ws-switcher-item current" : "ws-switcher-item",
          role: "option",
          ariaSelected: item.current ? "true" : "false",
          ...(hint && { ariaKeyShortcuts: `Control+${index + 1}` }),
        },
        h("span", { class: "ws-switcher-check" }, item.current ? "✓" : ""),
        h("span", { class: "ws-switcher-label" }, item.name),
        item.dot &&
          h("span", {
            class: "ws-switcher-dot",
            role: "img",
            ariaLabel: OPEN_ELSEWHERE,
            title: OPEN_ELSEWHERE,
          }),
        hint && h("span", { class: "ws-switcher-key" }, hint),
      );
      option.addEventListener("click", () => this.choose(() => this.actions.pick(item)));
      return option;
    });
    const command = (text: string, run: () => void) => {
      const each = h(
        "div",
        { class: "ws-switcher-command", role: "option", ariaSelected: "false" },
        text,
      );
      each.addEventListener("click", () => this.choose(run));
      return each;
    };
    const commands = [
      command("새 워크스페이스…", () => this.actions.create()),
      command("워크스페이스 관리…", () => this.actions.manage()),
    ];
    this.entries = [...options, ...commands];
    this.entries.forEach((entry, index) => (entry.id = `ws-switcher-entry-${index}`));
    this.list.replaceChildren(
      ...options,
      h("div", { class: "ws-switcher-separator", role: "separator" }),
      ...commands,
    );
    // A list read while it is open (another window changed the workspaces) keeps its place.
    this.highlighted = Math.min(this.highlighted, this.entries.length - 1);
    this.paint();
  }

  /** `restore`: give the keys back to where they were; not when they have been moved already. */
  close(restore = true): void {
    if (!this.isOpen) return;
    this.list.hidden = true;
    this.button.ariaExpanded = "false";
    document.removeEventListener("keydown", this.onKey, true);
    document.removeEventListener("beforeinput", this.onInput, true);
    document.removeEventListener("mousedown", this.onOutside, true);
    window.removeEventListener("blur", this.onBlur);
    const back = this.restoreTo;
    this.restoreTo = null;
    this.list.removeAttribute("aria-activedescendant");
    if (restore && back && back.isConnected && document.activeElement !== back) back.focus();
  }

  /** Opens the list as the button does; one open already stays as it is. */
  open(): void {
    if (this.isOpen) return;
    const active = document.activeElement;
    this.restoreTo = active instanceof HTMLElement && active !== document.body ? active : null;
    this.list.hidden = false;
    this.button.ariaExpanded = "true";
    this.highlighted = Math.max(
      0,
      this.items.findIndex((item) => item.current),
    );
    this.paint();
    // The list holds the keys while it is open, so no text input (a composition, an inserted text)
    // reaches the editor under it; `close` gives them back.
    this.list.focus({ preventScroll: true });
    // In the capture phase: the editor and the dialogs see the keys after this.
    document.addEventListener("keydown", this.onKey, true);
    document.addEventListener("beforeinput", this.onInput, true);
    document.addEventListener("mousedown", this.onOutside, true);
    window.addEventListener("blur", this.onBlur);
  }

  /** Closes the list, then runs what was chosen: it may hand the keys to a dialog. */
  private choose(run: () => void): void {
    this.close();
    run();
  }

  private paint(): void {
    this.entries.forEach((entry, index) =>
      entry.classList.toggle("highlight", this.isOpen && index === this.highlighted),
    );
    const entry = this.entries[this.highlighted];
    if (this.isOpen && entry) this.list.setAttribute("aria-activedescendant", entry.id);
    entry?.scrollIntoView?.({ block: "nearest" });
  }

  private readonly onKey = (event: KeyboardEvent): void => {
    const move = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (move) {
      const last = this.entries.length - 1;
      this.highlighted = Math.min(last, Math.max(0, this.highlighted + move));
      this.paint();
    } else if (event.key === "Enter") {
      this.entries[this.highlighted]?.click();
    } else if (event.key === "Escape") {
      this.close();
    } else if (event.isComposing || event.metaKey || event.ctrlKey) {
      // ⌃1 – ⌃9 and the shortcuts close it and go on.
      this.close();
      return;
    } else {
      // Typing waits until the list is closed rather than going into the editor under it.
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  /** An inserted text (an input method's, a paste) goes to the editor's last selection even with
   * the keys on the list: it is refused while the list is open. */
  private readonly onInput = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };

  /** The window went inactive. WKWebView leaves the focus on the list then and sends no focusout,
   * only this blur: the list closes and the keys go back to where they were, for when the window
   * returns. (A frame taking the keys blurs the window too, but the list's focusout comes first and
   * has closed it.) */
  private readonly onBlur = (): void => this.close();

  private readonly onOutside = (event: MouseEvent): void => {
    if (!this.el.contains(event.target as Node)) this.close();
  };
}
