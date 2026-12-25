import type { ActiveTheme } from "../theme/manager";
import { Banner } from "./banner";
import { type Controls, PLAIN_CONTROLS } from "./controls";
import { pickLanguage } from "./dialogs";
import type { Public } from "./dom";
import { Placeholder } from "./placeholder";
import { quickOpen } from "./quick-open";
import { openSettings } from "./settings";
import { StatusBar } from "./status-bar";
import { openUpdateDialog } from "./update-dialog";
import { openVersions } from "./versions";
import { TabBar, type TabBarActions, type TabStrip } from "./tab-bar";

/** The parts of the window a React one can stand in for (react design spec 「스위치」). */
export interface Screens {
  openSettings: typeof openSettings;
  pickLanguage: typeof pickLanguage;
  openVersions: typeof openVersions;
  openUpdateDialog: typeof openUpdateDialog;
  quickOpen: typeof quickOpen;
  tabBar(actions: TabBarActions): TabStrip;
  statusBar(): Public<StatusBar>;
  banner(...args: ConstructorParameters<typeof Banner>): Public<Banner>;
  placeholder(): Public<Placeholder>;
  /** Round the memo list and the trash. */
  listControls: Controls;
  /** Hears the theme as it is put on the page. */
  onTheme?(active: ActiveTheme): void;
}

export const PLAIN_SCREENS: Screens = {
  openSettings,
  pickLanguage,
  openVersions,
  openUpdateDialog,
  quickOpen,
  tabBar: (actions) => new TabBar(actions),
  statusBar: () => new StatusBar(),
  banner: (...args) => new Banner(...args),
  placeholder: () => new Placeholder(),
  listControls: PLAIN_CONTROLS,
};
