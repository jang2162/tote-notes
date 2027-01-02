import { Button, SettingsRow } from "@develma/ui";
import { useState } from "react";

import type { Backend, ExtensionRegistry, ThemeChoice, ThemeInfo } from "../../backend/types";
import { readTheme } from "../../theme/manager";
import { addedTheme, themeOptions, valueOf } from "../../ui/theme-options";
import { useSettings } from "./fields";
import { useInstall } from "./install";
import { RowError } from "./settings-store";

const ROW = "addTheme";

/** What the picker calls `choice`; null when the registry does not have it. */
function nameOf(choice: ThemeChoice, registry: ExtensionRegistry): string | null {
  const { modes, themes, selected } = themeOptions(choice, registry);
  const option = [...modes, ...themes].find(({ value }) => value === selected);
  return option && !option.disabled ? option.label : null;
}

/** What came of an install: the theme drawn with now, and the one to go back to. */
function applied(theme: ThemeInfo, before: ThemeChoice, registry: ExtensionRegistry): string {
  const count = registry.themes.filter((t) => t.extension === theme.extension).length;
  const name = nameOf(theme, registry);
  const said =
    count > 1
      ? [
          `테마 ${count}개를 설치하고 ‘${name}’ 테마를 적용했습니다.`,
          "다른 테마는 위에서 선택하세요.",
        ]
      : [`‘${name}’ 테마를 설치하고 적용했습니다.`];
  const last = valueOf(before) === valueOf(theme) ? null : nameOf(before, registry);
  if (last) said.push(`이전 테마는 ‘${last}’입니다.`);
  return said.join(" ");
}

/** 「테마 추가」: a theme installed here is drawn with at once; 「확장」 only installs it. Which one of
 * several that is, `addedTheme` says. */
export function AddTheme({ backend }: { backend: Backend }) {
  const { store, state } = useSettings();
  const add = useInstall(backend);
  const [busy, setBusy] = useState(false);
  /** Of the last install, and the theme it left: another one picked since is the end of it. */
  const [outcome, setOutcome] = useState<{ text: string; theme: string } | null>(null);
  // An old fake backend seed has no mode, which is auto.
  const before = state.loaded!.settings.theme.mode ?? "auto";

  const install = async () => {
    setBusy(true);
    await store.attempt(ROW, async () => {
      const ext = await add(() => backend.pickExtensionPackage());
      if (!ext) return;
      setOutcome(null);
      // Switched off, it brings no themes: adding one is asking for it.
      if (!ext.enabled) await backend.setExtensionEnabled(ext.id, true);
      const registry = await backend.extensionRegistry();
      const dark = document.documentElement.dataset.appearance === "dark";
      const theme = addedTheme(ext.id, registry, before, dark);
      if (!theme) {
        const text = `‘${ext.displayName}’ 확장을 설치했습니다. 이 확장에는 테마가 없습니다.`;
        return setOutcome({ text, theme: valueOf(before) });
      }
      // Read first: one that cannot be read would be drawn as no theme at all.
      await readTheme(backend, theme).catch((error: unknown) => {
        console.warn(`theme ${theme.label} could not be read`, error);
        throw new RowError(
          `‘${theme.label}’ 테마를 불러오지 못했습니다. 사용하던 테마를 그대로 사용합니다.`,
        );
      });
      const { extension, label } = theme;
      await backend.patchSettings({ themeMode: { extension, label } });
      setOutcome({ text: applied(theme, before, registry), theme: valueOf(theme) });
    });
    setBusy(false);
  };

  const said = outcome?.theme === valueOf(before) ? outcome.text : null;
  return (
    <SettingsRow
      label="테마 추가"
      description={
        <span role="status">
          {said ?? "VS Code 테마 파일(.vsix, .zip)을 설치하고 바로 적용합니다."}
        </span>
      }
      error={state.errors[ROW]}
    >
      <Button color="neutral" disabled={busy} disabledMode="aria" onClick={() => void install()}>
        파일에서 설치…
      </Button>
    </SettingsRow>
  );
}
