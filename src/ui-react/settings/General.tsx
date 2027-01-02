import { Button, SettingsGroup, SettingsRow, TextInput } from "@develma/ui";

import { TRASH_DAYS_MAX, TRASH_DAYS_MIN } from "../../backend/types";
import type { Backend, UpdateChannel } from "../../backend/types";
import { isSubmitEnter } from "../../ui/dialogs";
import { CHANNEL_NOTE, CHANNEL_OPTIONS } from "../../ui/settings";
import { NumberField, SelectRow, SwitchRow, useSettings, useTyped } from "./fields";
import { ToteCommand } from "./ToteCommand";

type Root = ReturnType<typeof useTyped>;

/** Typed in the dialog, not here: a path not saved yet outlives a look at another section. */
export function General({ backend, root }: { backend: Backend; root: Root }) {
  const { store, state } = useSettings();
  const { settings, roots, version } = state.loaded!;
  const saveRoot = () =>
    void store.save("workspaceRoot", { workspaceRoot: root.value.trim() || null });
  const pick = () =>
    store.attempt("workspaceRoot", async () => {
      // At the root in use: the default one, `~/.tote`, is hidden from a dialog left where it was.
      const folder = await backend.pickFolder((await backend.workspaceRoots()).current);
      if (folder) root.type(folder);
    });
  const days = settings.trash.retentionDays;
  return (
    <>
      <SettingsGroup title={<h2 className="tn-heading">메모 저장 위치</h2>}>
        <SettingsRow label="워크스페이스 루트" error={state.errors.workspaceRoot}>
          <TextInput
            name="workspaceRoot"
            className="tn-root"
            spellCheck={false}
            placeholder={roots.defaultShown}
            value={root.value}
            onChange={(event) => root.type(event.target.value)}
            onKeyDown={(event) => {
              if (!isSubmitEnter(event.nativeEvent)) return;
              event.preventDefault();
              saveRoot();
            }}
          />
          <Button color="neutral" onClick={() => void pick()}>
            폴더 선택…
          </Button>
          <Button color="neutral" onClick={saveRoot}>
            적용
          </Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={<h2 className="tn-heading">업데이트</h2>}>
        <SettingsRow label={`Tote Notes ${version}`.trim()} error={state.errors.checkUpdates}>
          {/* The menu's own 「업데이트 확인…」: it says what it found, in this window or a message box. */}
          <Button
            color="neutral"
            onClick={() =>
              void store.attempt("checkUpdates", () => backend.runMenuCommand("check-updates"))
            }
          >
            업데이트 확인
          </Button>
        </SettingsRow>
        <SwitchRow
          name="updatesAutoCheck"
          label="실행할 때 업데이트 확인"
          saved={settings.updates.autoCheck}
          patch={(on) => ({ updatesAutoCheck: on })}
        />
        <SelectRow
          name="updatesChannel"
          label="업데이트 채널"
          description={CHANNEL_NOTE}
          saved={settings.updates.channel ?? "stable"}
          patch={(channel) => ({ updatesChannel: channel as UpdateChannel })}
        >
          {CHANNEL_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectRow>
      </SettingsGroup>
      <SettingsGroup title={<h2 className="tn-heading">메뉴 막대와 터미널</h2>}>
        <SwitchRow
          name="trayVisible"
          label="메뉴 막대에 아이콘 표시"
          saved={settings.tray?.visible ?? false}
          patch={(on) => ({ trayVisible: on })}
        />
        <ToteCommand backend={backend} />
      </SettingsGroup>
      <SettingsGroup title={<h2 className="tn-heading">휴지통</h2>}>
        <SwitchRow
          name="trashAuto"
          label="휴지통 자동 비우기"
          saved={days !== null}
          patch={(on) => ({ trashRetentionDays: on ? store.get().trashDays : null })}
        />
        <SettingsRow
          label="보관 기간"
          description="기간이 지난 메모는 영구 삭제되며 되돌릴 수 없습니다."
          isDisabled={days === null}
          error={state.errors.trashRetentionDays}
        >
          <NumberField
            name="trashRetentionDays"
            saved={state.trashDays}
            min={TRASH_DAYS_MIN}
            max={TRASH_DAYS_MAX}
            below="revert"
            suffix="일"
            patch={(value) => ({ trashRetentionDays: value })}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
