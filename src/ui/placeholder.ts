import { h } from "./dom";

export interface PlaceholderAction {
  label: string;
  run(): void;
  /** The one thing to do here, `hint` saying more of it under the pointer and `note` over it. */
  primary?: { hint: string; note?: string | null };
}

/** A sentence in the editor's place, and a button when there is something to do about it. */
export class Placeholder {
  readonly el: HTMLElement = h("div", { class: "editor-placeholder-body" });

  show(text: string, action?: PlaceholderAction): void {
    const children: Node[] = [h("p", { textContent: text })];
    if (action?.primary?.note) children.push(h("p", { textContent: action.primary.note }));
    if (action) {
      const button = h("button", { textContent: action.label });
      button.addEventListener("click", () => action.run());
      if (action.primary) {
        button.classList.add("primary");
        button.title = action.primary.hint;
      }
      children.push(button);
    }
    this.el.replaceChildren(...children);
  }

  destroy(): void {}
}
