import type { EditorState } from "@codemirror/state";
import { Banner, Button, EmptyState, StatusBar, StatusBarButton, StatusBarItem } from "@develma/ui";

import { CharCounter } from "../editor/char-count";
import type { Banner as PlainBanner, BannerKind, BannerState } from "../ui/banner";
import type { Public } from "../ui/dom";
import type { Placeholder, PlaceholderAction } from "../ui/placeholder";
import { positionText, type StatusBar as PlainStatusBar } from "../ui/status-bar";
import { island } from "./island";
import { Store, useStore } from "./store";

interface Status {
  message: string;
  isError: boolean;
  position: string;
  count: string;
  language: string;
  pickLanguage?: () => void;
  undo?: () => void;
}

function Bar({ store }: { store: Store<Status> }) {
  const { message, isError, position, count, language, pickLanguage, undo } = useStore(store);
  return (
    <StatusBar
      className="statusbar"
      // With nothing to say (an empty pane) it would be a stray line under the placeholder.
      hidden={!(message || position || count || language)}
      end={
        <>
          <StatusBarItem className="status-position" hidden={!position}>
            {position}
          </StatusBarItem>
          <StatusBarItem className="status-count" hidden={!count}>
            {count}
          </StatusBarItem>
          <StatusBarButton
            className="status-language"
            hidden={!language}
            aria-label={`언어: ${language}`}
            title={pickLanguage && "언어 변경"}
            disabled={!pickLanguage}
            preventFocusOnPress
            onClick={pickLanguage}
          >
            {language}
          </StatusBarButton>
        </>
      }
    >
      <StatusBarItem
        isLive
        className={isError ? "status-message error" : "status-message"}
        color={isError ? "danger" : "default"}
      >
        {message}
      </StatusBarItem>
      {undo ? (
        <StatusBarButton className="tn-undo" preventFocusOnPress onClick={undo}>
          되돌리기
        </StatusBarButton>
      ) : null}
    </StatusBar>
  );
}

export class ReactStatusBar implements Public<PlainStatusBar> {
  private readonly store = new Store<Status>({
    message: "",
    isError: false,
    position: "",
    count: "",
    language: "",
  });
  readonly el = island(<Bar store={this.store} />, "tn-statusbar").el;
  private counting = false;
  private readonly counter = new CharCounter((label) => this.store.set({ count: label ?? "" }));
  /** What `setPosition` was last given, for the count once it is switched on. */
  private shown: EditorState | null = null;

  get showsError(): boolean {
    return this.store.get().isError;
  }

  setMessage(message: string, tone: "normal" | "error" = "normal"): void {
    this.store.set({ message, isError: tone === "error", undo: undefined });
  }

  offerUndo(undo: () => void): void {
    this.store.set({ undo });
  }

  setPosition(state: EditorState | null, { edited = false }: { edited?: boolean } = {}): void {
    this.shown = state;
    if (this.counting) this.counter.request(state, { edited });
    this.store.set({ position: state ? positionText(state) : "" });
  }

  setCharCount(on: boolean): void {
    if (on === this.counting) return;
    this.counting = on;
    if (on) return this.counter.request(this.shown, { edited: false });
    this.counter.cancel();
    this.store.set({ count: "" });
  }

  setLanguage(language: string, pickLanguage?: () => void): void {
    this.store.set({ language, pickLanguage });
  }
}

const COLORS = {
  conflict: "danger",
  deleted: "danger",
  info: "info",
  trash: "default",
} as const satisfies Record<BannerKind, string>;

export class ReactBanner implements Public<PlainBanner> {
  private readonly part = island(null, "tn-banner");
  readonly el = this.part.el;

  constructor(private readonly acted: () => void = () => {}) {}

  render(state: BannerState | null): void {
    this.part.draw(
      state && (
        <Banner
          // A new sentence is a new banner, to be read out as one.
          key={state.text}
          className={`banner banner-${state.kind}`}
          live="assertive"
          color={COLORS[state.kind]}
          action={
            <div className="tn-answers">
              {state.actions.map(({ label, run }) => (
                <Button
                  key={label}
                  size="sm"
                  color="neutral"
                  label={label}
                  preventFocusOnPress
                  onClick={() => {
                    run();
                    this.acted();
                  }}
                />
              ))}
            </div>
          }
        >
          <span className="banner-text">{state.text}</span>
        </Banner>
      ),
    );
  }

  hide(): void {
    this.render(null);
  }

  destroy(): void {
    this.part.destroy();
  }
}

export class ReactPlaceholder implements Public<Placeholder> {
  private readonly part = island(null, "editor-placeholder-body");
  readonly el = this.part.el;

  show(text: string, action?: PlaceholderAction): void {
    this.part.draw(
      text && (
        <EmptyState
          title={<p className="tn-line">{text}</p>}
          action={
            action && (
              <Button
                color={action.primary ? "primary" : "neutral"}
                label={action.label}
                title={action.primary?.hint}
                preventFocusOnPress
                onClick={() => action.run()}
              />
            )
          }
        >
          {action?.primary?.note}
        </EmptyState>
      ),
    );
  }

  destroy(): void {
    this.part.destroy();
  }
}
