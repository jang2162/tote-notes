import { Button, SettingsGroup, SettingsRow, TextInput } from "@develma/ui";

import { TRASH_DAYS_DEFAULT, TRASH_DAYS_MAX, TRASH_DAYS_MIN } from "../../backend/types";
import type { Backend } from "../../backend/types";
import { isSubmitEnter } from "../../ui/dialogs";
import { NumberField, SwitchRow, useSettings, useTyped } from "./fields";
import { useState } from "react";

type Root = ReturnType<typeof useTyped>;

/** Typed in the dialog, not here: a path not saved yet outlives a look at another section. */
export function General({ backend, root }: { backend: Backend; root: Root }) {
  const { store, state } = useSettings();
  const { settings, roots } = state.loaded!;
  const saveRoot = () =>
    void store.save("workspaceRoot", { workspaceRoot: root.value.trim() || null });
  const pick = () =>
    store.attempt("workspaceRoot", async () => {
      // At the root in use: the default one, `~/.tote`, is hidden from a dialog left where it was.
      const folder = await backend.pickFolder((await backend.workspaceRoots()).current);
      if (folder) root.type(folder);
    });
  const days = settings.trash.retentionDays;
  // Off, the field keeps the days it shows, for when it is on again.
  const [kept, setKept] = useState(days ?? TRASH_DAYS_DEFAULT);
  if (days !== null && days !== kept) setKept(days);
  return (
    <>
      <SettingsGroup title={<h2 className="tn-heading">메모를 두는 곳</h2>}>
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
      <SettingsGroup title={<h2 className="tn-heading">앱</h2>}>
        <SwitchRow
          name="updatesAutoCheck"
          label="실행할 때 업데이트 확인"
          saved={settings.updates.autoCheck}
          patch={(on) => ({ updatesAutoCheck: on })}
        />
        <SwitchRow
          name="trayVisible"
          label="메뉴 막대에 아이콘 보이기"
          saved={settings.tray?.visible ?? false}
          patch={(on) => ({ trayVisible: on })}
        />
      </SettingsGroup>
      <SettingsGroup title={<h2 className="tn-heading">휴지통</h2>}>
        <SwitchRow
          name="trashAuto"
          label="휴지통 자동 비우기"
          saved={days !== null}
          patch={(on) => ({ trashRetentionDays: on ? kept : null })}
        />
        <SettingsRow
          label="메모를 영구 삭제할 때까지"
          isDisabled={days === null}
          error={state.errors.trashRetentionDays}
        >
          <NumberField
            name="trashRetentionDays"
            saved={kept}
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
