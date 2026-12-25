import { PLAIN_SCREENS } from "../../ui/screens";
import type { SettingsOptions } from "../../ui/settings";
import { ask } from "../ask";
import { SettingsDialog } from "./SettingsDialog";

/** `openSettings` of src/ui/settings.ts drawn with React: the same options, the same promise. */
export const openSettings = (options: SettingsOptions): Promise<void> =>
  ask(
    (close) => <SettingsDialog {...options} onClose={() => close()} />,
    () => PLAIN_SCREENS.openSettings(options),
  );
