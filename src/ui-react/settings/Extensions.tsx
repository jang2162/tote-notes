import {
  Alert,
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
      title: `‘${ext.displayName}’ 확장을 제거할까요?`,
      description: "이 확장의 테마와 언어를 사용할 수 없게 됩니다.",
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
          title: `설치된 ${id} ${version} 확장을 교체할까요?`,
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
        <span className="tn-note">설치한 확장에서는 테마와 언어만 사용할 수 있습니다.</span>
      </div>
      {state.errors.install ? (
        <Alert color="danger" live="polite" onClose={() => store.clear("install")}>
          {state.errors.install}
        </Alert>
      ) : null}
      {registry.problems.length > 0 ? (
        <Alert color="warn" title="불러오지 못한 확장">
          <ul className="tn-problems">
            {registry.problems.map((problem) => (
              <li key={problem.path}>{`${problem.path}: ${problem.message}`}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {(["user", "bundled"] as const).map((source) => {
        const extensions = registry.extensions.filter((ext) => ext.source === source);
        return extensions.length > 0 ? (
          <SettingsGroup
            key={source}
            title={
              <h2 className="tn-heading">{source === "user" ? "직접 설치한 확장" : "기본 확장"}</h2>
            }
          >
            {extensions.map((ext) => (
              <ExtensionRow key={ext.id} ext={ext} backend={backend} />
            ))}
          </SettingsGroup>
        ) : null;
      })}
      <SettingsGroup title={<h2 className="tn-heading">우선순위</h2>}>
        <SettingsRow label="같은 파일 형식을 여러 확장이 지원하면" error={state.errors.precedence}>
          <RadioGroup
            name="precedence"
            orientation="horizontal"
            value={precedence}
            onChange={(value) => setPrecedence(value as "user" | "bundled")}
          >
            <Radio value="user">직접 설치한 확장 우선</Radio>
            <Radio value="bundled">기본 확장 우선</Radio>
          </RadioGroup>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
