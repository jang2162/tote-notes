import {
  Badge,
  DocTabList,
  type DocTabDragEvent,
  docTabIndexAt,
  SystemIcon,
  Tabs,
} from "@develma/ui";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { h } from "../ui/dom";
import type { TabBarActions, TabDrag, TabPreview, TabStrip, TabView } from "../ui/tab-bar";
import { Root } from "./Root";

const NAME = "열린 문서";

/** The tab moved to make `after` of `before`, and its place as `Tabs.place` counts it: its own old
 * place too. Null when no one tab was moved. */
export function movedTab(
  before: readonly string[],
  after: readonly string[],
): { id: string; index: number } | null {
  if (before.every((id, at) => id === after[at])) return null;
  const without = (ids: readonly string[], id: string) => ids.filter((each) => each !== id).join();
  const id = before.find((each) => without(before, each) === without(after, each));
  if (id === undefined) return null;
  const to = after.indexOf(id);
  return { id, index: to > before.indexOf(id) ? to + 1 : to };
}

function Strip({
  tabs,
  actions,
  landing,
  asked,
  onDragOutside,
}: {
  tabs: TabView[];
  actions: TabBarActions;
  /** Where a tab from another bar would go. */
  landing: number | null;
  /** Whether a key or a press is being handled now. */
  asked: () => boolean;
  onDragOutside: (event: DocTabDragEvent<TabView>) => void;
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
        label={NAME}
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
        // A press leaves the keys in the editor, and a syllable being composed there.
        preventFocusOnPress
        landingIndex={landing}
        onReorder={(next) => {
          const ids = (list: readonly TabView[]) => list.map((tab) => tab.id);
          const moved = movedTab(ids(tabs), ids(next));
          if (moved) actions.place(moved.id, moved.index);
        }}
        onDragOutside={onDragOutside}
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

/** The tab bar drawn with `DocTabList`. The part moves a tab within the bar; out of it — over
 * another pane or out of the window — the window says where the tab goes (`TabBarActions.drag`). */
export class ReactTabBar implements TabStrip {
  readonly el = h("div", { class: "tn-tabbar" });
  private readonly root;
  private tabs: TabView[] = [];
  private landing: number | null = null;
  /** The tab dragged out of this bar, while it is. */
  private drag: TabDrag | null = null;

  constructor(private readonly actions: TabBarActions) {
    const holder = h("div", { class: "tn-tabbar-root" });
    this.el.append(holder);
    this.root = createRoot(holder);
    // Only the bar's own free space: a tab or its close button is the event's target there.
    this.el.addEventListener("dblclick", (event) => {
      if (this.isFree(event.target as Element)) actions.newTab();
    });
    // The active tab pressed again gives the keys back to its editor; to the part it is no change.
    this.el.addEventListener("mousedown", (event) => {
      const pressed = (event.target as Element).closest('[role=tab][aria-selected="true"]');
      const active = this.tabs.find((tab) => tab.active);
      if (event.button === 0 && pressed && active) actions.select(active.id);
    });
  }

  destroy(): void {
    this.root.unmount();
  }

  isFree(target: Element): boolean {
    return this.el.contains(target) && !target.closest("[role=presentation]");
  }

  render(tabs: TabView[]): void {
    this.tabs = tabs;
    this.draw();
  }

  preview(drag: TabPreview): number;
  preview(drag: null): void;
  preview(drag: TabPreview | null): number {
    const strip = this.el.querySelector<HTMLElement>("[role=tablist]");
    const landing = drag && strip ? docTabIndexAt(strip, drag.x) : null;
    if (landing !== this.landing) {
      this.landing = landing;
      this.draw();
    }
    return landing ?? 0;
  }

  /** The part dims it itself. */
  markOut(): void {}

  /** Only a plain bar opens a gap as wide as the tab; this one draws a line. */
  widthOf(): number {
    return 0;
  }

  private draw(): void {
    flushSync(() =>
      this.root.render(
        <Root className="tn-tabbar-scope">
          <Strip
            tabs={this.tabs}
            actions={this.actions}
            landing={this.landing}
            asked={() => this.asked()}
            onDragOutside={(event) => this.outside(event)}
          />
        </Root>,
      ),
    );
  }

  private outside(event: DocTabDragEvent<TabView>): void {
    const { type, item, clientX, clientY, screenX, screenY } = event;
    if (type === "return") {
      this.drag?.cancel();
      this.drag = null;
      return;
    }
    const drag = (this.drag ??= this.actions.drag(item.id));
    if (type === "move") return drag.over(clientX, clientY);
    this.drag = null;
    drag.drop(clientX, clientY, screenX, screenY);
  }

  /** Whether what runs now is the answer to a key or a press in this bar. */
  private asked(): boolean {
    const event = window.event;
    return !!event && event.target instanceof Node && this.el.contains(event.target);
  }
}
