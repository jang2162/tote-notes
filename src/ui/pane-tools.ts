import type { MenuPoint } from "../backend/types";

export interface PaneToolsActions {
  /** Between the text and its preview. */
  preview(): void;
  /** The pane's menu, asked for at a point of the window. */
  menu(at: MenuPoint): void;
}

export interface PaneToolsState {
  /** Whether the tab on show is a preview; null when its kind has none. */
  preview: boolean | null;
  /** 미리보기 전환's shortcut, for the button's tooltip. */
  previewKeys: string | null | undefined;
}

/** The buttons at the right end of a pane's tab bar (src/ui-react/pane-tools.tsx; the plain screens
 * have none). */
export interface PaneTools {
  readonly el: HTMLElement;
  /** Null for a pane without a tab, which has nothing for them to act on. */
  render(state: PaneToolsState | null): void;
  destroy(): void;
}
