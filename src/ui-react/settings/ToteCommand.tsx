import { Button, SettingsRow } from "@develma/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";

import type { Backend, CliStatus } from "../../backend/types";
import { useSettings } from "./fields";
import { RowError } from "./settings-store";

const ROW = "toteCommand";

function describe(cli: CliStatus | null, fresh: boolean): ReactNode {
  if (cli?.state === "taken")
    return `${cli.at}에 Tote Notes가 만들지 않은 파일이 있어 설치할 수 없습니다.`;
  if (cli?.state !== "installed") return "터미널에서 글이나 파일을 바로 메모로 엽니다.";
  const where = `${cli.at}에 ${fresh ? "설치했습니다" : "설치되어 있습니다"}.`;
  if (cli.onPath) return where;
  return (
    <>
      {`${where} 셸의 PATH에 이 폴더가 없으면 ~/.zshrc에 다음 줄을 추가하세요.`}
      <code className="tn-code">{'export PATH="$HOME/.local/bin:$PATH"'}</code>
    </>
  );
}

/** Whether a terminal finds `tote`, and 「셸 명령 설치…」 beside it. Only looked at until the button is
 * pressed, and again as the window comes back: what was in its place may be gone by then. */
export function ToteCommand({ backend }: { backend: Backend }) {
  const { store, state } = useSettings();
  const [cli, setCli] = useState<CliStatus | null>(null);
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Counts what was asked: an answer from before the latest is dropped. */
  const asked = useRef(0);

  useEffect(() => {
    const look = async () => {
      const mine = ++asked.current;
      const found = await backend.cliStatus().catch((): CliStatus => ({ state: "missing" }));
      if (mine === asked.current) setCli(found);
    };
    const again = () => void look();
    again();
    window.addEventListener("focus", again);
    return () => {
      asked.current++;
      window.removeEventListener("focus", again);
    };
  }, [backend]);

  const install = async () => {
    setBusy(true);
    await store.attempt(ROW, async () => {
      asked.current++;
      try {
        setCli(await backend.installCli());
        setFresh(true);
      } catch (error) {
        const found = await backend.cliStatus();
        setCli(found);
        // The row says that itself.
        if (found.state === "taken") return;
        throw new RowError(
          `설치하지 못했습니다: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });
    setBusy(false);
  };

  return (
    <SettingsRow
      label="터미널에서 tote 명령 사용"
      description={<span role="status">{describe(cli, fresh)}</span>}
      error={state.errors[ROW]}
    >
      <Button
        color="neutral"
        disabled={busy || !cli || cli.state === "taken"}
        disabledMode="aria"
        onClick={() => void install()}
      >
        {cli?.state === "installed" ? "다시 설치" : "설치"}
      </Button>
    </SettingsRow>
  );
}
