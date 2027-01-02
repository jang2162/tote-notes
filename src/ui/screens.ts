import type { Kept } from "../app/docs";
import type { ActiveTheme } from "../theme/manager";
import { Banner } from "./banner";
import type { ComparedView } from "./compare";
import { type Controls, PLAIN_CONTROLS } from "./controls";
import { pickLanguage } from "./dialogs";
import type { Public } from "./dom";
import type { PaneTools, PaneToolsActions } from "./pane-tools";
import { Placeholder } from "./placeholder";
import { quickOpen } from "./quick-open";
import { openSettings } from "./settings";
import { StatusBar } from "./status-bar";
import type { Store } from "./store";
import { SettingsButton } from "./settings-button";
import { SidebarToggle } from "./sidebar-toggle";
import { TrashButton } from "./trash-button";
import { UpdateButton } from "./update-button";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { openUpdateDialog } from "./update-dialog";
import { openVersions } from "./versions";
import { TabBar, type TabBarActions, type TabStrip } from "./tab-bar";

/** The parts of the window a React one can stand in for (react design spec 「스위치」). */
export interface Screens {
  openSettings: typeof openSettings;
  pickLanguage: typeof pickLanguage;
  openVersions: typeof openVersions;
  /** Absent on the plain screens, whose conflict banner has the two answers alone. */
  openCompare?(
    compared: Store<ComparedView>,
    pick: (side: Kept) => Promise<boolean>,
  ): Promise<void>;
  openUpdateDialog: typeof openUpdateDialog;
  quickOpen: typeof quickOpen;
  tabBar(actions: TabBarActions): TabStrip;
  /** Absent on the plain screens. */
  paneTools?(actions: PaneToolsActions): PaneTools;
  switcher(...args: ConstructorParameters<typeof WorkspaceSwitcher>): Public<WorkspaceSwitcher>;
  settingsButton(...args: ConstructorParameters<typeof SettingsButton>): Public<SettingsButton>;
  trashButton(...args: ConstructorParameters<typeof TrashButton>): Public<TrashButton>;
  updateButton(...args: ConstructorParameters<typeof UpdateButton>): Public<UpdateButton>;
  sidebarToggle(...args: ConstructorParameters<typeof SidebarToggle>): Public<SidebarToggle>;
  /** A window under `OVER_BELOW` has the sidebar over the editor instead of beside it. */
  readonly sidebarOver?: boolean;
  /** In the workspace search and the large text viewer's find row. */
  searchControls: Controls;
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
  switcher: (...args) => new WorkspaceSwitcher(...args),
  settingsButton: (...args) => new SettingsButton(...args),
  trashButton: (...args) => new TrashButton(...args),
  updateButton: (...args) => new UpdateButton(...args),
  sidebarToggle: (...args) => new SidebarToggle(...args),
  searchControls: PLAIN_CONTROLS,
  statusBar: () => new StatusBar(),
  banner: (...args) => new Banner(...args),
  placeholder: () => new Placeholder(),
  listControls: PLAIN_CONTROLS,
};
