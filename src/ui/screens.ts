import type { ActiveTheme } from "../theme/manager";
import { pickLanguage } from "./dialogs";
import { openSettings } from "./settings";
import { openUpdateDialog } from "./update-dialog";
import { openVersions } from "./versions";
import { TabBar, type TabBarActions, type TabStrip } from "./tab-bar";

/** The parts of the window a React one can stand in for (react design spec 「스위치」). */
export interface Screens {
  openSettings: typeof openSettings;
  pickLanguage: typeof pickLanguage;
  openVersions: typeof openVersions;
  openUpdateDialog: typeof openUpdateDialog;
  tabBar(actions: TabBarActions): TabStrip;
  /** Hears the theme as it is put on the page. */
  onTheme?(active: ActiveTheme): void;
}

export const PLAIN_SCREENS: Screens = {
  openSettings,
  pickLanguage,
  openVersions,
  openUpdateDialog,
  tabBar: (actions) => new TabBar(actions),
};
