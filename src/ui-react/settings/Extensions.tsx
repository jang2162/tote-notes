import {
  Alert,
  Badge,
  Button,
  Radio,
  RadioGroup,
  SettingsGroup,
  SettingsRow,
  Switch,
  useConfirm,
} from "@develma/ui";
import { useState } from "react";

import { errorCode, type Backend, type ExtensionSummary } from "../../backend/types";
import { usePicked, useSettings } from "./fields";

function ExtensionRow({ ext, backend }: { ext: ExtensionSummary; backend: Backend }) {
  const { store, state } = useSettings();
  const confirm = useConfirm();
  const [enabled, setEnabled] = usePicked(ext.enabled, (on) =>
    store.attempt(ext.id, () => backend.setExtensionEnabled(ext.id, on)),
  );
  const remove = async () => {
    const sure = await confirm({
      tone: "danger",
      title: `${ext.displayName} 을(를) 제거할까요?`,
      description: "이 확장의 테마와 언어를 쓸 수 없게 됩니다. 다시 쓰려면 새로 설치해야 합니다.",
      confirmLabel: "제거",
    });
    if (sure) await store.attempt(ext.id, () => backend.removeExtension(ext.id));
  };
  return (
    <SettingsRow
      label={ext.displayName}
      description={`${ext.id}@${ext.version}`}
      error={state.errors[ext.id]}
    >
      <Badge>{ext.source === "bundled" ? "번들" : "사용자"}</Badge>
      {ext.source === "user" ? (
        <>
          <Switch isSelected={enabled} onChange={setEnabled} />
          <Button
            color="danger"
            size="sm"
            aria-label={`${ext.displayName} 제거`}
            onClick={() => void remove()}
          >
            제거
          </Button>
        </>
      ) : null}
    </SettingsRow>
  );
}

export function Extensions({ backend }: { backend: Backend }) {
  const { store, state } = useSettings();
  const { registry, settings } = state.loaded!;
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [precedence, setPrecedence] = usePicked(settings.extensions.precedence, (value) =>
    store.save("precedence", { precedence: value }),
  );

  const install = async (pick: () => Promise<string | null>) => {
    setBusy(true);
    await store.attempt("install", async () => {
      const path = await pick();
      if (!path) return;
      try {
        await backend.installExtension(path, false);
      } catch (error) {
        if (errorCode(error) !== "already-installed") throw error;
        const [id, version] = (error instanceof Error ? error.message : String(error)).split(" ");
        const sure = await confirm({
          title: `${id} ${version} 이(가) 이미 설치돼 있습니다. 교체할까요?`,
          confirmLabel: "교체",
        });
        if (sure) await backend.installExtension(path, true);
      }
    });
    setBusy(false);
  };

  return (
    <>
      <div className="tn-actions">
        <Button
          color="neutral"
          disabled={busy}
          disabledMode="aria"
          onClick={() => void install(() => backend.pickExtensionPackage())}
        >
          파일에서 설치…
        </Button>
        <Button
          color="neutral"
          disabled={busy}
          disabledMode="aria"
          onClick={() => void install(() => backend.pickFolder())}
        >
          폴더에서 설치…
        </Button>
        <span className="tn-note">사용자 설치 확장의 뷰어는 아직 실리지 않습니다.</span>
      </div>
      {state.errors.install ? (
        <Alert color="danger" live="polite" onClose={() => store.clear("install")}>
          {state.errors.install}
        </Alert>
      ) : null}
      {registry.problems.length > 0 ? (
        <Alert color="warn" title="읽지 못한 확장">
          <ul className="tn-problems">
            {registry.problems.map((problem) => (
              <li key={problem.path}>{`${problem.path}: ${problem.message}`}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <SettingsGroup title={<h2 className="tn-heading">설치한 확장</h2>}>
        {registry.extensions.map((ext) => (
          <ExtensionRow key={`${ext.source}:${ext.id}`} ext={ext} backend={backend} />
        ))}
      </SettingsGroup>
      <SettingsGroup title={<h2 className="tn-heading">우선순위</h2>}>
        <SettingsRow label="같은 확장자를 두 확장이 주장하면" error={state.errors.precedence}>
          <RadioGroup
            name="precedence"
            orientation="horizontal"
            value={precedence}
            onChange={(value) => setPrecedence(value as "user" | "bundled")}
          >
            <Radio value="user">사용자 설치 우선</Radio>
            <Radio value="bundled">번들 우선</Radio>
          </RadioGroup>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
