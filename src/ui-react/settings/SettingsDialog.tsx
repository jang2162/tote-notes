import { Alert, Button, Dialog, Tab, TabList, TabPanel, Tabs } from "@develma/ui";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { SECTIONS, type SettingsOptions, type SettingsSection } from "../../ui/settings";
import { useStore } from "../store";
import { Appearance } from "./Appearance";
import { Extensions } from "./Extensions";
import { SettingsProvider, useTyped } from "./fields";
import { General } from "./General";
import { SettingsStore } from "./settings-store";
import { ShortcutStore } from "./shortcut-store";
import { Shortcuts } from "./Shortcuts";
import { WorkspaceStore } from "./workspace-store";
import { Workspaces } from "./Workspaces";

/** The class of the dialog's box. */
export const SETTINGS_DIALOG = "tn-settings";

const NARROW = window.matchMedia("(max-width: 560px)");
const useNarrow = () =>
  useSyncExternalStore(
    (listener) => {
      NARROW.addEventListener("change", listener);
      return () => NARROW.removeEventListener("change", listener);
    },
    () => NARROW.matches,
  );

/** The settings screen: every change is saved as it is made; the workspace root, a path, waits for
 * 「적용」 or Enter. */
export function SettingsDialog(options: SettingsOptions & { onClose: () => void }) {
  const { backend, onClose } = options;
  const [stores] = useState(() => ({
    settings: new SettingsStore(backend),
    shortcuts: new ShortcutStore(backend, options.onConfigChanged),
    workspaces: new WorkspaceStore(backend, options.onWorkspacesChanged),
  }));
  const { onConfigChanged } = options;
  useEffect(() => {
    void stores.settings.read();
    const unsubscribe = onConfigChanged(() => void stores.settings.read());
    return () => {
      unsubscribe();
      stores.shortcuts.dispose();
      stores.workspaces.dispose();
    };
  }, [stores, onConfigChanged]);
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="설정"
      size="xl"
      className={SETTINGS_DIALOG}
    >
      <SettingsProvider value={stores.settings}>
        <Sections options={options} stores={stores} />
      </SettingsProvider>
    </Dialog>
  );
}

function Sections({
  options,
  stores,
}: {
  options: SettingsOptions;
  stores: { settings: SettingsStore; shortcuts: ShortcutStore; workspaces: WorkspaceStore };
}) {
  const { backend, onSection } = options;
  const narrow = useNarrow();
  const { loaded, problem } = useStore(stores.settings);
  const [section, setSection] = useState<SettingsSection>(options.section ?? "general");
  const root = useTyped(loaded?.settings.workspaceRoot ?? "");

  // Opened at a section (「워크스페이스 관리…」): that one is the last seen, as if picked.
  const [opened] = useState(section);
  useEffect(() => {
    onSection?.(opened);
  }, [onSection, opened]);

  // The keys start on the section's tab, as they always have: the arrows are then the sections'.
  const box = useRef<HTMLDivElement>(null);
  // A frame later: the part draws its tabs in a second pass, and the dialog takes the keys first.
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      box.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  const contents: Record<SettingsSection, ReactNode> = {
    general: loaded && <General backend={backend} root={root} />,
    workspaces: <Workspaces backend={backend} store={stores.workspaces} />,
    appearance: loaded && <Appearance />,
    shortcuts: <Shortcuts store={stores.shortcuts} />,
    extensions: loaded && <Extensions backend={backend} />,
  };
  return (
    <div ref={box} className="tn-sections">
      <Tabs
        className="tn-tabs"
        orientation={narrow ? "horizontal" : "vertical"}
        selectedKey={section}
        onSelectionChange={(key) => {
          // The section goes before the press takes the keys from a field in it: left now, the field
          // saves what was typed, as it does on every other way out of it.
          const field = document.activeElement;
          if (field instanceof HTMLElement && field.closest("[role=tabpanel]")) field.blur();
          setSection(key as SettingsSection);
          onSection?.(key as SettingsSection);
        }}
      >
        <TabList variant="pill" aria-label="설정 구역" className="tn-tab-list">
          {SECTIONS.map(([id, label]) => (
            <Tab key={id} id={id} className="tn-tab">
              {label}
            </Tab>
          ))}
        </TabList>
        <TabPanel key={section} id={section} className="tn-panel">
          {problem ? (
            <Alert
              color="danger"
              action={
                <Button
                  size="sm"
                  color="neutral"
                  label="다시 시도"
                  onClick={() => void stores.settings.read()}
                />
              }
            >
              {problem}
            </Alert>
          ) : null}
          {contents[section]}
        </TabPanel>
      </Tabs>
    </div>
  );
}
