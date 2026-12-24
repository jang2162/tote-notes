import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { contrastRatio } from "../theme/contrast";
import {
  DEFAULT_VARIABLES,
  themeKind,
  themeVariables,
  type Appearance,
} from "../theme/vscode-theme";
import { uiTheme } from "./theme";

const THEMES = new URL("../../node_modules/tm-themes/themes/", import.meta.url);

/** What a VS Code theme becomes on the page, then on the React parts. */
function drawn(theme: { type?: string; colors?: Record<string, string> }) {
  const kind = themeKind(undefined, theme.type, "light");
  const variables = themeVariables({ colors: theme.colors ?? {} }, kind);
  return { kind, variables, ...uiTheme(variables, kind) };
}

describe("uiTheme", () => {
  for (const kind of ["light", "dark"] as Appearance[]) {
    it(`${kind}: tote's own colours reach the parts, all readable`, () => {
      const own = DEFAULT_VARIABLES[kind];
      const { vars, issues } = uiTheme(own, kind);
      // The parts ask 7 of the text, on a pressed card too; tote's own dark text keeps the 4.5 it is
      // held to elsewhere.
      const short = issues.filter(({ token, ratio }) => token !== "fg" || ratio < 4.5);
      expect(short).toEqual([]);
      expect(vars).toMatchObject({
        "--ui-bg": own["--bg"],
        "--ui-fg": own["--fg"],
        "--ui-accent": own["--accent"],
        "--ui-on-accent": own["--accent-fg"],
        "--ui-sunken": own["--sidebar-bg"],
        "--ui-border": own["--border"],
      });
    });
  }

  it("takes an installed theme's accent, background and text as they are", () => {
    const { vars } = drawn({
      type: "dark",
      colors: {
        "editor.background": "#282a36",
        "editor.foreground": "#f8f8f2",
        "button.background": "#bd93f9",
      },
    });
    expect(vars).toMatchObject({
      "--ui-bg": "#282a36",
      "--ui-fg": "#f8f8f2",
      "--ui-accent": "#bd93f9",
    });
  });

  it("moves the lightness of an accent the background hides, and nothing else of the theme", () => {
    const colors = {
      "editor.background": "#1e1e1e",
      "editor.foreground": "#d4d4d4",
      "button.background": "#0e2f56",
    };
    const { vars, issues } = drawn({ type: "dark", colors });
    expect(vars["--ui-accent"]).not.toBe("#0e2f56");
    expect(contrastRatio(vars["--ui-accent"], "#1e1e1e")).toBeGreaterThanOrEqual(3);
    // Still a blue.
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(vars["--ui-accent"].slice(at, at + 2), 16));
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
    expect(vars).toMatchObject({ "--ui-bg": "#1e1e1e", "--ui-fg": "#d4d4d4" });
    expect(issues.filter(({ token }) => token.includes("accent"))).toEqual([]);
  });

  it("mixes a translucent colour over the background, and reads hsl()", () => {
    const { vars } = drawn({
      type: "dark",
      colors: {
        "editor.background": "#000000",
        "editor.foreground": "#ffffff",
        "sideBar.background": "#ffffff20",
        "button.background": "hsl(120, 100%, 50%)",
      },
    });
    expect(vars["--ui-sunken"]).toBe("#202020");
    expect(vars["--ui-accent"]).toBe("#00ff00");
  });

  it("leaves out a dark side bar on a light theme, whose text cannot be read on it", () => {
    const { vars, issues } = drawn({
      type: "light",
      colors: {
        "editor.background": "#ffffff",
        "editor.foreground": "#000000",
        "sideBar.background": "#2d3e4c",
      },
    });
    expect(contrastRatio(vars["--ui-fg"], vars["--ui-sunken"])).toBeGreaterThan(7);
    expect(issues.filter((issue) => issue.against.startsWith("sunken"))).toEqual([]);
  });

  // Real themes: only the theme's own text may fall short, never the accent or a colour made here.
  // Two themes (red, tokyo-night) have an accent near the danger fill: said, not
  // changed.
  it.each(readdirSync(THEMES).filter((file) => file.endsWith(".json")))("%s is drawn", (file) => {
    const { vars, issues } = drawn(JSON.parse(readFileSync(new URL(file, THEMES), "utf8")));
    expect(contrastRatio(vars["--ui-accent"], vars["--ui-bg"])).toBeGreaterThanOrEqual(3);
    expect(
      issues.filter(({ token, against }) => token !== "fg" && against !== "danger-fill"),
    ).toEqual([]);
  });
});
