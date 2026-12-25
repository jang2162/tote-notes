import { useEffect } from "react";

import { isSubmitEnter } from "../ui/dialogs";

/** What `CommandPalette` does not do with the keys. Enter that only ends a composition picks
 * nothing, and the palette opens with the entry at `start` picked, so Enter takes it at once.
 * TODO(develma-ui): gone once the part does both; 0.11.0 does neither. */
export function usePaletteKeys(start: number): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter" && !isSubmitEnter(event)) event.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  useEffect(() => {
    // The part picks by the arrow keys alone, once its list is there.
    queueMicrotask(() => {
      const input = document.activeElement;
      if (!(input instanceof HTMLInputElement) || input.value) return;
      for (let at = 0; at <= start; at++)
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    // Only as it opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
