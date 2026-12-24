import { applyTheme, createTheme, type ThemeInput, type ThemeIssue } from "@develma/ui/theme";

import { contrastRatio, opaque } from "../theme/contrast";
import type { ActiveTheme } from "../theme/manager";
import { DEFAULT_VARIABLES, type Appearance } from "../theme/vscode-theme";

/** The `--ui-*` colours for the 22 variables the installed theme gave (`themeVariables`): its
 * background, text, accent, side and widget backgrounds and borders are the theme's as they are.
 * The rest is made from them, not taken: in most themes the muted text, the error text and the
 * selection background, as they are, fall under the contrast the parts ask for (react design spec
 * 「테마」). A side or widget background the theme's text cannot be read on is left out too: it is
 * for a text of its own (`sideBar.foreground`), which tote does not read. */
export function uiTheme(
  variables: Record<string, string>,
  kind: Appearance,
): { vars: Record<string, string>; issues: ThemeIssue[] } {
  const base = DEFAULT_VARIABLES[kind];
  const read = (name: string, over: string): string => {
    try {
      return opaque(variables[name] ?? base[name], over);
    } catch {
      return opaque(base[name], over);
    }
  };
  // A page is never see-through: a translucent background lies on the appearance's own.
  const bg = read("--bg", base["--bg"]);
  const fg = read("--fg", bg);
  const accent = read("--accent", bg);
  const onAccent = read("--accent-fg", accent);
  const surface = (name: string) => {
    const color = read(name, bg);
    return contrastRatio(fg, color) < 3 ? undefined : color;
  };
  const input: ThemeInput = {
    mode: kind,
    bg,
    fg,
    accent,
    sunken: surface("--sidebar-bg"),
    popover: surface("--panel-bg"),
    border: read("--border", bg),
    danger: read("--danger", bg),
  };
  if (contrastRatio(onAccent, accent) >= 4.5) input.onAccent = onAccent;
  return createTheme(input);
}

/** Puts `active` on the page for the React screens, as `applyToDocument` does for the rest. */
export function applyUiTheme(active: ActiveTheme): void {
  const root = document.documentElement;
  applyTheme(root, uiTheme(active.variables, active.kind).vars);
  root.dataset.uiTheme = active.kind;
}
