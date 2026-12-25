import { useEffect } from "react";

import { isSubmitEnter } from "../ui/dialogs";

/** What `CommandPalette` does not do with the keys. Enter that only ends a composition picks
 * nothing. The entry at `start` is picked while nothing is typed and the first one found after any
 * edit, so Enter takes it at once.
 * TODO(develma-ui): gone once the part does all three; 0.11.0 does none. */
export function usePaletteKeys(start: number): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter" && !isSubmitEnter(event)) event.stopPropagation();
    };
    // The part picks the first entry for a letter added or composed, and drops the pick for any
    // other edit. Hangul in WKWebView is such an edit: it sends no composition events and replaces
    // the last syllable (`insertReplacementText`). So the part is told of a letter each time; what
    // the field does with the edit stays the event's own.
    const onEdit = (event: InputEvent) => {
      if (!(event.target instanceof HTMLInputElement) || event.inputType === "insertText") return;
      event.stopPropagation();
      event.target.dispatchEvent(
        new InputEvent("beforeinput", { inputType: "insertText", bubbles: true }),
      );
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("beforeinput", onEdit, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("beforeinput", onEdit, true);
    };
  }, []);
  useEffect(() => {
    // The part picks by the arrow keys alone, once its list is there.
    const pickStart = (input: EventTarget | null, presses: number) => {
      if (!(input instanceof HTMLInputElement) || input.value) return;
      for (let press = 0; press < presses; press++)
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    };
    queueMicrotask(() => pickStart(document.activeElement, start + 1));
    // Emptied, the field has the first entry picked by the edit.
    const onInput = ({ target }: Event) => setTimeout(() => pickStart(target, start));
    document.addEventListener("input", onInput);
    return () => document.removeEventListener("input", onInput);
    // Only as it opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
