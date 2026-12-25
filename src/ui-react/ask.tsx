import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { holdWindow } from "../ui/dialogs";
import { h } from "../ui/dom";
import { Root, type RootLabels } from "./Root";

/** Draws a dialog that answers once and has the window until it has (`holdWindow`). A React dialog
 * that fails is taken away and `plain` stands in, rather than a window that takes no command
 * because a dialog no one sees has it. */
export function ask<T>(
  draw: (answer: (value: T) => void) => ReactNode,
  plain: () => Promise<T>,
  labels?: RootLabels,
): Promise<T> {
  return new Promise((resolve) => {
    // The dialog is drawn under `body`; this only holds the root, out of the window's grid.
    const holder = h("div", { hidden: true });
    document.body.append(holder);
    const root = createRoot(holder, {
      onUncaughtError: (error) => {
        console.error("a React dialog failed", error);
        queueMicrotask(() => {
          if (end()) resolve(plain());
        });
      },
    });
    const release = holdWindow({
      takeKeys: () => {
        const dialogs = document.querySelectorAll<HTMLElement>("[role=dialog], [role=alertdialog]");
        dialogs[dialogs.length - 1]?.focus();
      },
    });
    let open = true;
    // At once, with no fading out: the keys are the editor's from the next one on.
    const end = (): boolean => {
      if (!open) return false;
      open = false;
      root.unmount();
      holder.remove();
      release();
      return true;
    };
    const answer = (value: T) => {
      if (end()) resolve(value);
    };
    flushSync(() => root.render(<Root labels={labels}>{draw(answer)}</Root>));
  });
}
