import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { holdWindow, isCompositionKey } from "../../ui/dialogs";
import { h } from "../../ui/dom";
import { PLAIN_SCREENS } from "../../ui/screens";
import type { SettingsOptions } from "../../ui/settings";
import { Root } from "../Root";
import { SettingsDialog, SETTINGS_DIALOG } from "./SettingsDialog";

/** `openSettings` of src/ui/settings.ts drawn with React: the same options, the same promise. */
export function openSettings(options: SettingsOptions): Promise<void> {
  return new Promise((resolve) => {
    // The dialog is drawn under `body`; this only holds the root, out of the window's grid.
    const holder = h("div", { hidden: true });
    document.body.append(holder);
    const root = createRoot(holder, {
      // React has taken the screen away: the plain one stands in, rather than a window that takes
      // no command because a dialog no one sees has it.
      onUncaughtError: (error) => {
        console.error("the React settings screen failed", error);
        queueMicrotask(() => {
          if (end()) resolve(PLAIN_SCREENS.openSettings(options));
        });
      },
    });
    // The Esc that cancels a Korean syllable is not the dialog's (`isCompositionKey`), which the part
    // does not know.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isCompositionKey(event)) event.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    const release = holdWindow({
      takeKeys: () =>
        document.querySelector<HTMLElement>(`.${SETTINGS_DIALOG} [role=dialog]`)?.focus(),
    });
    let open = true;
    // At once, with no fading out: the keys are the editor's from the next one on.
    const end = (): boolean => {
      if (!open) return false;
      open = false;
      root.unmount();
      holder.remove();
      document.removeEventListener("keydown", onKey, true);
      release();
      return true;
    };
    const close = () => {
      if (end()) resolve();
    };
    flushSync(() =>
      root.render(
        <Root>
          <SettingsDialog {...options} onClose={close} />
        </Root>,
      ),
    );
  });
}
