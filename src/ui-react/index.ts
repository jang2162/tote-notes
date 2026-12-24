import "@develma/ui/styles.css";
import "./app.css";

import type { ReactPart } from "../ui/react-parts";
import { PLAIN_SCREENS, type Screens } from "../ui/screens";
import { openSettings } from "./settings/open";
import { ReactTabBar } from "./tab-bar";
import { applyUiTheme } from "./theme";

/** The window's parts with `parts` drawn by React and the rest as they are. */
export function reactScreens(parts: ReadonlySet<ReactPart>): Screens {
  return {
    openSettings: parts.has("settings") ? openSettings : PLAIN_SCREENS.openSettings,
    tabBar: parts.has("tabs") ? (actions) => new ReactTabBar(actions) : PLAIN_SCREENS.tabBar,
    onTheme: applyUiTheme,
  };
}
