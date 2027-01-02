import "@develma/ui/styles.css";
import "./app.css";

import { askWith } from "../ui/dialogs";
import type { ReactPart } from "../ui/react-parts";
import { PLAIN_SCREENS, type Screens } from "../ui/screens";
import { ReactBanner, ReactPlaceholder, ReactStatusBar } from "./bars";
import { openCompare } from "./compare";
import { REACT_CONTROLS } from "./controls";
import { pickLanguage } from "./language";
import { ReactPaneTools } from "./pane-tools";
import { REACT_QUESTIONS } from "./questions";
import { quickOpen } from "./quick-open";
import { openUpdateDialog } from "./update";
import { openVersions } from "./versions";
import { openSettings } from "./settings/open";
import { ReactTabBar } from "./tab-bar";
import {
  ReactSettingsButton,
  ReactSidebarToggle,
  ReactTrashButton,
  ReactUpdateButton,
} from "./sidebar-buttons";
import { ReactSwitcher } from "./switcher";
import { applyUiTheme } from "./theme";

/** The window's parts with `parts` drawn by React and the rest as they are. */
export function reactScreens(parts: ReadonlySet<ReactPart>): Screens {
  if (parts.has("dialogs")) askWith(REACT_QUESTIONS);
  return {
    ...PLAIN_SCREENS,
    ...(parts.has("dialogs") && { pickLanguage, openVersions, openCompare, openUpdateDialog }),
    ...(parts.has("quick") && { quickOpen }),
    openSettings: parts.has("settings") ? openSettings : PLAIN_SCREENS.openSettings,
    ...(parts.has("tabs") && {
      tabBar: (actions) => new ReactTabBar(actions),
      paneTools: (actions) => new ReactPaneTools(actions),
    }),
    ...(parts.has("sidebar") && {
      switcher: (actions) => new ReactSwitcher(actions),
      settingsButton: (onPress) => new ReactSettingsButton(onPress),
      trashButton: (onPress) => new ReactTrashButton(onPress),
      updateButton: (onPress, onShown) => new ReactUpdateButton(onPress, onShown),
      sidebarToggle: (role, onPress) => new ReactSidebarToggle(role, onPress),
      searchControls: REACT_CONTROLS,
      sidebarOver: true,
    }),
    ...(parts.has("bars") && {
      statusBar: () => new ReactStatusBar(),
      banner: (acted) => new ReactBanner(acted),
      placeholder: () => new ReactPlaceholder(),
    }),
    ...(parts.has("lists") && { listControls: REACT_CONTROLS }),
    onTheme: applyUiTheme,
  };
}
