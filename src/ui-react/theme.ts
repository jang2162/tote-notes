import { applyTheme, createTheme, type ThemeInput, type ThemeIssue } from "@develma/ui/theme";

import { contrastRatio, opaque } from "../theme/contrast";
import type { ActiveTheme } from "../theme/manager";
import { DEFAULT_VARIABLES, type Appearance } from "../theme/vscode-theme";

/** The `--ui-*` colours for the 22 variables the installed theme gave (`themeVariables`): its
 * background, text, accent, side background and borders are the theme's as they are.
 * The rest is made from them, not taken: in most themes the muted text, the error text and the
 * selection background, as they are, fall under the contrast the parts ask for (react design spec
 * 「테마」). A side background the theme's text cannot be read on is left out too: it is for a text of
 * its own (`sideBar.foreground`), which tote does not read. An accent that cannot be told from the
 * background has its lightness moved, its hue kept: the accent alone is changed like this, every
 * other colour of the theme is only reported (the owner's decision, 2026-12-24). What floats over the page is not given
 * `--panel-bg`: tote's own dialogs lie on `--bg`. */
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
  const side = read("--sidebar-bg", bg);
  const input: ThemeInput = {
    mode: kind,
    bg,
    fg,
    accent,
    adjustAccent: true,
    sunken: contrastRatio(fg, side) < 3 ? undefined : side,
    border: read("--border", bg),
    danger: read("--danger", bg),
  };
  const made = createTheme(input);
  // The theme's own text on the accent, if it can be read on the accent as it is drawn.
  if (contrastRatio(onAccent, made.vars["--ui-accent"]) < 4.5) return made;
  return createTheme({ ...input, onAccent });
}

/** Puts `active` on the page for the React screens, as `applyToDocument` does for the rest. */
export function applyUiTheme(active: ActiveTheme): void {
  const root = document.documentElement;
  applyTheme(root, uiTheme(active.variables, active.kind).vars);
  root.dataset.uiTheme = active.kind;
}
