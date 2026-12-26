import { Button, Dialog } from "@develma/ui";
import { useEffect, useState } from "react";

import type { Backend, UpdateOffer } from "../backend/types";
import { openUpdateDialog as plainUpdateDialog } from "../ui/update-dialog";
import { type StageButton, stageView, UpdateRun, working } from "../ui/update-run";
import { ask } from "./ask";

/** One dialog per window, as src/ui/update-dialog.ts has it. */
let open = false;

function UpdateDialog({
  backend,
  offer,
  close,
}: {
  backend: Backend;
  offer: UpdateOffer;
  close: () => void;
}) {
  const [, redraw] = useState({});
  const [run] = useState(() => new UpdateRun(backend, offer, () => redraw({})));
  useEffect(() => () => run.dispose(), [run]);
  const { text, notes, status, buttons } = stageView(run.offer, run.stage);
  const busy = working(run.stage);
  const act = { close, install: run.install, restart: run.restart };
  const press = ({ does }: StageButton) => void act[does]();
  return (
    <Dialog
      isOpen
      size="md"
      title={text}
      showCloseButton={false}
      isKeyboardDismissDisabled={busy}
      onOpenChange={close}
      footer={buttons.map((button) => (
        <Button
          // Another stage's button is another button: the keys go to the new primary one.
          key={`${run.stage.kind}-${button.label}`}
          autoFocus={button.primary}
          color={button.primary ? undefined : "neutral"}
          disabled={busy}
          onClick={() => press(button)}
        >
          {button.label}
        </Button>
      ))}
    >
      {notes ? (
        <details className="tn-notes">
          <summary>변경 사항</summary>
          <pre>{notes}</pre>
        </details>
      ) : null}
      {status ? <p role="status">{status}</p> : null}
    </Dialog>
  );
}

/** `openUpdateDialog` of src/ui/update-dialog.ts drawn with React. */
export async function openUpdateDialog(backend: Backend, offer: UpdateOffer): Promise<void> {
  if (open) return;
  open = true;
  try {
    await ask<void>(
      (answer) => <UpdateDialog {...{ backend, offer }} close={() => answer()} />,
      () => plainUpdateDialog(backend, offer),
    );
  } finally {
    open = false;
  }
}
