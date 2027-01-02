import { Button, Menu, MenuItem, MenuSection, MenuSeparator, SystemIcon } from "@develma/ui";

import type { Public } from "../ui/dom";
import {
  OPEN_ELSEWHERE,
  shortcutHint,
  type SwitcherItem,
  type WorkspaceSwitcher,
} from "../ui/workspace-switcher";
import { useEffect, useRef } from "react";
import { island } from "./island";
import { Store, useStore } from "./store";

type Actions = ConstructorParameters<typeof WorkspaceSwitcher>[0];

interface State {
  items: SwitcherItem[];
  name: string;
  isOpen: boolean;
}

/** In the entry the menu opens on: the part's own menu takes the keys on no entry when the mouse or
 * the menu bar opened it, and ↓ would go to the first rather than the next. After its effects. */
function TakesKeys() {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    queueMicrotask(() => at.current?.closest<HTMLElement>("[role^=menuitem]")?.focus());
  }, []);
  return <span ref={at} />;
}

function Switcher({
  store,
  onOpenChange,
  onAfterClose,
  choose,
  actions,
}: {
  store: Store<State>;
  onOpenChange: (isOpen: boolean) => void;
  onAfterClose: () => void;
  choose: (run: () => void) => void;
  actions: Actions;
}) {
  const { items, name, isOpen } = useStore(store);
  const current = items.find((item) => item.current);
  const first = current ?? items[0];
  return (
    <Menu
      {...{ isOpen, onOpenChange, onAfterClose }}
      placement="bottom start"
      className="tn-switcher-menu ws-switcher-list"
      trigger={
        <Button
          className="tn-wide ws-switcher-button"
          color="neutral"
          align="between"
          title={name}
          endIcon={<SystemIcon name="chevronDown" />}
          preventFocusOnPress
        >
          <span className="tn-cut">{name}</span>
        </Button>
      }
    >
      <MenuSection
        aria-label="워크스페이스"
        selectionMode="single"
        selectedKeys={current ? [current.path] : []}
      >
        {items.map((item, index) => (
          <MenuItem
            key={item.path}
            id={item.path}
            className={item.current ? "ws-switcher-item current" : "ws-switcher-item"}
            textValue={item.name}
            shortcut={shortcutHint(index) ?? undefined}
            onAction={() => choose(() => actions.pick(item))}
          >
            <span className="tn-switcher-item">
              <span className="tn-cut ws-switcher-label">{item.name}</span>
              {item === first && <TakesKeys />}
              {item.dot && (
                <span
                  className="ws-switcher-dot"
                  role="img"
                  aria-label={OPEN_ELSEWHERE}
                  title={OPEN_ELSEWHERE}
                />
              )}
            </span>
          </MenuItem>
        ))}
      </MenuSection>
      <MenuSeparator />
      <MenuItem className="ws-switcher-command" onAction={() => choose(actions.create)}>
        새 워크스페이스…
      </MenuItem>
      <MenuItem className="ws-switcher-command" onAction={() => choose(actions.manage)}>
        워크스페이스 관리…
      </MenuItem>
    </Menu>
  );
}

/** The workspace switcher drawn with `Menu`. The keys go back to where they were — the editor most
 * often, not the button — and only then does what was chosen run: it may hand them to a dialog. */
export class ReactSwitcher implements Public<WorkspaceSwitcher> {
  private readonly store = new Store<State>({ items: [], name: "", isOpen: false });
  readonly el: HTMLElement;
  private restoreTo: HTMLElement | null = null;
  private chosen: (() => void) | null = null;

  constructor(actions: Actions) {
    this.el = island(
      <Switcher
        store={this.store}
        onOpenChange={(isOpen) => (isOpen ? this.open() : this.close())}
        onAfterClose={() => this.closed()}
        choose={(run) => (this.chosen = run)}
        actions={actions}
      />,
      "ws-switcher",
    ).el;
    // Before the press: the part gives the keys to its button first, then opens the menu.
    this.el.addEventListener("pointerdown", () => this.keep(), true);
  }

  get isOpen(): boolean {
    return this.store.get().isOpen;
  }

  render(items: SwitcherItem[], name: string): void {
    this.store.set({ items, name });
  }

  open(): void {
    if (this.isOpen) return;
    this.keep();
    this.store.set({ isOpen: true });
    document.addEventListener("keydown", this.onKey, true);
    document.addEventListener("beforeinput", this.onInput, true);
    document.addEventListener("focusin", this.onFocus, true);
    document.addEventListener("focusout", this.onLeave, true);
    window.addEventListener("blur", this.onBlur);
  }

  /** Where the keys are now is where they go back to; on the button itself, it stays as it was. */
  private keep(): void {
    const active = document.activeElement;
    if (this.isOpen || this.el.contains(active)) return;
    this.restoreTo = active instanceof HTMLElement && active !== document.body ? active : null;
  }

  /** `restore`: false when the keys have been moved elsewhere already. */
  close(restore = true): void {
    if (!this.isOpen) return;
    if (!restore) this.restoreTo = null;
    document.removeEventListener("keydown", this.onKey, true);
    document.removeEventListener("beforeinput", this.onInput, true);
    document.removeEventListener("focusin", this.onFocus, true);
    document.removeEventListener("focusout", this.onLeave, true);
    window.removeEventListener("blur", this.onBlur);
    this.store.set({ isOpen: false });
  }

  private closed(): void {
    const { restoreTo, chosen } = this;
    this.restoreTo = this.chosen = null;
    if (restoreTo?.isConnected) restoreTo.focus();
    chosen?.();
  }

  /** ⌃1 – ⌃9 and the shortcuts close it and go on. */
  private readonly onKey = (event: KeyboardEvent): void => {
    if (event.isComposing || event.metaKey || event.ctrlKey) this.close();
  };

  /** An inserted text (an input method's, a paste) goes to the editor's last selection even with
   * the keys on the menu. */
  private readonly onInput = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };

  /** A menu bar action put the keys in an editor: the menu is no use to them. */
  private readonly onFocus = (event: FocusEvent): void => {
    const target = event.target as Element;
    if (!target.closest(".tn-switcher-menu") && !this.el.contains(target)) this.close(false);
  };

  /** The window went inactive and no element took the keys: they go back for when it returns. */
  private readonly onLeave = (event: FocusEvent): void => {
    if (event.relatedTarget === null && !document.hasFocus()) this.close();
  };

  /** WKWebView leaves the focus where it is then, and sends only this. */
  private readonly onBlur = (): void => this.close();
}
