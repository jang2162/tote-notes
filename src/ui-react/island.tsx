import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root as ReactRoot } from "react-dom/client";

import { h } from "../ui/dom";
import { Root } from "./Root";

export interface Island {
  readonly el: HTMLElement;
  draw(node: ReactNode): void;
  /** It is gone from the page for good. */
  destroy(): void;
}

const roots = new WeakMap<Element, ReactRoot>();

/** Every island in `el` is gone from the page for good. */
export function destroyIslands(el: HTMLElement): void {
  for (const each of el.querySelectorAll(".tn-island")) roots.get(each)?.unmount();
}

/** A React part in a place of its own among the app's elements, drawn at once. */
export function island(node: ReactNode, className = ""): Island {
  const el = h("div", { class: `tn-island ${className}`.trim() });
  const root = createRoot(el);
  roots.set(el, root);
  const draw = (next: ReactNode) =>
    flushSync(() => root.render(<Root className="tn-island-scope">{next}</Root>));
  draw(node);
  return { el, draw, destroy: () => root.unmount() };
}
