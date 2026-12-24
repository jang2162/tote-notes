import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { holdWindow } from "../../ui/dialogs";
import { h } from "../../ui/dom";
import type { SettingsOptions } from "../../ui/settings";
import { Root } from "../Root";
import { SettingsDialog, SETTINGS_DIALOG } from "./SettingsDialog";

/** `openSettings` of src/ui/settings.ts drawn with React: the same options, the same promise. */
export function openSettings(options: SettingsOptions): Promise<void> {
  return new Promise((resolve) => {
    // The dialog is drawn under `body`; this only holds the root, out of the window's grid.
    const holder = h("div", { hidden: true });
    document.body.append(holder);
    const root = createRoot(holder);
    const release = holdWindow({
      takeKeys: () =>
        document.querySelector<HTMLElement>(`.${SETTINGS_DIALOG} [role=dialog]`)?.focus(),
    });
    let open = true;
    // At once, with no fading out: the keys are the editor's from the next one on.
    const close = () => {
      if (!open) return;
      open = false;
      root.unmount();
      holder.remove();
      release();
      resolve();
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
