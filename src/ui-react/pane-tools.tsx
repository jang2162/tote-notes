import { IconButton } from "@develma/ui";

import type { PaneTools, PaneToolsActions, PaneToolsState } from "../ui/pane-tools";
import { Stroke, withKeys } from "./controls";
import { island } from "./island";

const EYE =
  "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0z";

const Dots = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden>
    {[3.5, 8, 12.5].map((x) => (
      <circle key={x} cx={x} cy="8" r="1.3" />
    ))}
  </svg>
);

export class ReactPaneTools implements PaneTools {
  private readonly part = island(null, "tn-pane-tools");
  readonly el = this.part.el;

  constructor(private readonly actions: PaneToolsActions) {}

  render(state: PaneToolsState | null): void {
    this.el.hidden = state === null;
    this.part.draw(
      state && (
        <div className="tn-pane-tools-row">
          {state.preview !== null && (
            <IconButton
              size="sm"
              label="미리보기"
              tooltip={withKeys("미리보기", state.previewKeys)}
              aria-pressed={state.preview}
              icon={<Stroke path={EYE} />}
              preventFocusOnPress
              onClick={() => this.actions.preview()}
            />
          )}
          <IconButton
            size="sm"
            label="메모 메뉴"
            aria-haspopup="menu"
            icon={<Dots />}
            preventFocusOnPress
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              this.actions.menu({ x: box.left, y: box.bottom + 2 });
            }}
          />
        </div>
      ),
    );
  }

  destroy(): void {
    this.part.destroy();
  }
}
