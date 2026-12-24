import { Badge, DocTabList, SystemIcon, Tabs } from "@develma/ui";
import { flushSync } from "react-dom";
import { createRoot, type Root as ReactRoot } from "react-dom/client";

import { h } from "../ui/dom";
import { TabBar, type TabBarActions, type TabView } from "../ui/tab-bar";
import { Root } from "./Root";

function Strip({
  tabs,
  actions,
  asked,
}: {
  tabs: TabView[];
  actions: TabBarActions;
  /** Whether a key or a press is being handled now. */
  asked: () => boolean;
}) {
  return (
    <Tabs
      selectedKey={tabs.find((tab) => tab.active)?.id ?? ""}
      // A tab shown is a file read, and the editor takes the keys then: the arrows only walk the
      // tabs, and Enter shows one.
      keyboardActivation="manual"
      onSelectionChange={(key) => {
        // Drawn with no active tab — one on its way to another pane — the part picks the first by
        // itself. Only the person picks a tab.
        if (!asked()) return;
        const tab = tabs.find((each) => each.id === key);
        if (tab && !tab.active) actions.select(tab.id);
      }}
    >
      <DocTabList
        label="열린 문서"
        className="tn-strip"
        items={tabs}
        getKey={(tab) => tab.id}
        getText={(tab) => tab.title}
        getTooltip={(tab) => <span className="tn-hint">{tab.hint}</span>}
        isUnsaved={(tab) => tab.dirty && !tab.failed}
        closeLabel={(name) => `${name} 탭 닫기`}
        getIcon={(tab) =>
          tab.failed ? (
            <SystemIcon name="warning" />
          ) : tab.external ? (
            <SystemIcon name="externalLink" />
          ) : null
        }
        getBadge={(tab) =>
          tab.failed ? (
            <Badge color="danger">저장 실패</Badge>
          ) : tab.trashed ? (
            <Badge>휴지통</Badge>
          ) : null
        }
        onClose={(tab) => actions.close(tab.id)}
        onContextMenu={(tab, event) => {
          // The webview's own menu (Reload, Inspect Element) is no use on a tab.
          event.preventDefault();
          actions.menu(tab.id);
        }}
      />
    </Tabs>
  );
}

/** The tab bar drawn with `DocTabList`. The part's own reordering is HTML5 drag and drop within one
 * strip; the app's drag goes over panes and out of the window with the pointer (`TabBar.follow`), so
 * the press is taken from the part and the preview moves the part's tabs.
 * TODO(develma-ui): `boxOf` and the `transform` reach into the part. Gone once `DocTabList` hands
 * out a tab's press and its box; 0.9.0 does not. */
export class ReactTabBar extends TabBar {
  private readonly root: ReactRoot;
  private asked = false;

  constructor(actions: TabBarActions) {
    super(actions);
    const holder = h("div", { class: "tn-tabbar-root" });
    this.el.append(holder);
    // Before React hears it (its root is `holder`): the part would put the focus on the tab, out of
    // the editor and out of a syllable being composed there.
    for (const type of ["pointerdown", "mousedown", "click"] as const)
      this.el.addEventListener(type, (event) => this.press(event), { capture: true });
    for (const type of ["keydown", "keyup", "click"] as const) {
      this.el.addEventListener(type, () => (this.asked = true), { capture: true });
      this.el.addEventListener(type, () => (this.asked = false));
    }
    this.root = createRoot(holder);
  }

  protected override makeBar(): HTMLElement {
    return h("div", { class: "tn-tabbar" });
  }

  override destroy(): void {
    this.root.unmount();
  }

  override isFree(target: Element): boolean {
    return this.el.contains(target) && !this.tabEls().some((el) => el.contains(target));
  }

  override render(tabs: TabView[]): void {
    flushSync(() =>
      this.root.render(
        <Root className="tn-tabbar-scope">
          <Strip tabs={tabs} actions={this.actions} asked={() => this.asked} />
        </Root>,
      ),
    );
    const els = this.tabEls();
    for (const el of els) el.classList.toggle("dragging-out", this.idOf(el) === this.out);
    this.settle(els);
  }

  protected override get strip(): HTMLElement {
    return this.el.querySelector<HTMLElement>("[role=tablist]") ?? this.el;
  }

  /** The part scrolls the picked tab into view itself. */
  protected override reveal(): void {}

  /** The boxes around the tabs, each with its close button. */
  protected override tabEls(): HTMLElement[] {
    return [...this.el.querySelectorAll<HTMLElement>("[role=tab]")].flatMap(
      (tab) => tab.closest<HTMLElement>("[role=presentation]") ?? [],
    );
  }

  protected override idOf(el: HTMLElement): string | undefined {
    return el.querySelector<HTMLElement>("[role=tab]")?.dataset.key;
  }

  /** A press of the mouse on a tab is the app's: it picks the tab at once and may drag it. One no
   * pointer made (`detail` 0: an accessibility press) and the close button's are the part's. */
  private press(event: PointerEvent | MouseEvent): void {
    const tab = (event.target as Element).closest<HTMLElement>("[role=tab]");
    if (!tab || event.button !== 0 || (event.type === "click" && event.detail === 0)) return;
    const id = tab.dataset.key;
    const box = tab.closest<HTMLElement>("[role=presentation]");
    if (id === undefined || !box) return;
    event.stopPropagation();
    if (event.type === "pointerdown") this.follow(id, event as PointerEvent, box);
    if (event.type === "mousedown") {
      event.preventDefault();
      this.actions.select(id);
    }
  }
}
