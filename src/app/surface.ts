import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import type { Banner } from "../ui/banner";
import { h, type Public } from "../ui/dom";
import type { Placeholder, PlaceholderAction } from "../ui/placeholder";
import type { Screens } from "../ui/screens";

/** What the view holds while the editor is hidden. */
const DETACHED = EditorState.create({ extensions: EditorView.editable.of(false) });

/** The editor area: the editor, a placeholder sentence, or a panel (a viewer, the large text
 * viewer). One of them is visible at a time, under the tab's banner when it has one. */
export class Surface {
  // CodeMirror's own CSS sets `display` on .cm-editor with !important, so its host is what hides.
  private readonly editorHost: HTMLElement;
  private readonly placeholderHost: HTMLElement;
  private readonly placeholder: Public<Placeholder>;
  private readonly panelHost = h("div", { class: "panel-host" });
  readonly banner: Public<Banner>;
  readonly el: HTMLElement;

  constructor(
    private readonly view: EditorView,
    screens: Pick<Screens, "banner" | "placeholder">,
  ) {
    this.editorHost = h("div", { class: "editor-host" }, view.dom);
    this.placeholder = screens.placeholder();
    this.placeholderHost = h("div", { class: "editor-placeholder" }, this.placeholder.el);
    this.banner = screens.banner(() => {
      if (this.showsEditor) this.view.focus();
    });
    this.el = h(
      "div",
      { class: "surface" },
      this.banner.el,
      h("div", { class: "editor-area" }, this.editorHost, this.placeholderHost, this.panelHost),
    );
    this.showNothing();
  }

  get showsEditor(): boolean {
    return !this.editorHost.hidden;
  }

  /** `focus`: false for a pane other than the focused one, which must not take the keys. */
  showEditor(state: EditorState, scrollAnchor: number, focus = true): void {
    this.only(this.editorHost);
    this.view.setState(state);
    const anchor = Math.min(scrollAnchor, state.doc.length);
    this.view.dispatch({ effects: EditorView.scrollIntoView(anchor, { y: "start" }) });
    this.view.requestMeasure();
    if (focus) this.view.focus();
  }

  /** The tab on show was read again: its new state, scrolled to `scrollAnchor`, without taking
   * the focus from wherever it is. */
  replaceState(state: EditorState, scrollAnchor: number): void {
    this.view.setState(state);
    const anchor = Math.min(scrollAnchor, state.doc.length);
    this.view.dispatch({ effects: EditorView.scrollIntoView(anchor, { y: "start" }) });
    this.view.requestMeasure();
  }

  showPlaceholder(text: string, action?: PlaceholderAction): void {
    this.only(this.placeholderHost);
    this.placeholder.show(text, action);
  }

  showPanel(el: HTMLElement): void {
    this.only(this.panelHost);
    this.panelHost.replaceChildren(el);
  }

  /** Between a tab switch and what the new tab shows: nothing, and keys typed are dropped. */
  showNothing(): void {
    this.showPlaceholder("");
  }

  /** What a pane with no tab says: how to start, and a button that does. */
  showEmpty(view: {
    title: string;
    note: string | null;
    hint: string;
    action: { label: string; run: () => void };
  }): void {
    this.showPlaceholder(view.title, {
      ...view.action,
      primary: { hint: view.hint, note: view.note },
    });
  }

  /** The pane is gone from the page for good. */
  destroy(): void {
    this.banner.destroy();
    this.placeholder.destroy();
  }

  private only(shown: HTMLElement): void {
    for (const part of [this.editorHost, this.placeholderHost, this.panelHost])
      part.hidden = part !== shown;
    if (shown !== this.panelHost) this.panelHost.replaceChildren();
    // A hidden editor still takes keys in WebKit, blurred or not, and the tab whose state it
    // holds would save them; that tab keeps its state in its own `Doc`.
    if (shown !== this.editorHost) this.view.setState(DETACHED);
  }
}
