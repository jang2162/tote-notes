import type { Backend, UpdateOffer } from "../backend/types";
import { modal } from "./dialogs";
import { h } from "./dom";
import { type Stage, stageView, UpdateRun, working } from "./update-run";

/** One dialog per window: an offer that comes while one is open (the menu's check) is not stacked
 * on it. */
let open = false;

/** Asks about `offer`; on 「업데이트하고 다시 시작」 installs it, then restarts tote through the
 * write-then-quit round (`restartForUpdate`). Nothing is downloaded until the person says so. */
export async function openUpdateDialog(backend: Backend, offer: UpdateOffer): Promise<void> {
  if (open) return;
  open = true;
  let run: UpdateRun | null = null;
  try {
    await modal<true>(
      (close) => {
        const dialog = h("div", { class: "modal update", role: "dialog" });
        const draw = (stage: Stage) =>
          dialog.replaceChildren(
            ...contents(steps.offer, stage, {
              close: () => close(null),
              install: () => void steps.install(),
              restart: () => void steps.restart(),
            }),
          );
        const steps = new UpdateRun(backend, offer, (stage) => {
          draw(stage);
          dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
        });
        run = steps;
        draw(steps.stage);
        return dialog;
      },
      { holdEscape: () => run !== null && working(run.stage) },
    );
  } finally {
    (run as UpdateRun | null)?.dispose();
    open = false;
  }
}

function contents(
  offer: UpdateOffer,
  stage: Stage,
  act: Record<"close" | "install" | "restart", () => void>,
): Node[] {
  const { text, notes, status, buttons } = stageView(offer, stage);
  return [
    h("p", { textContent: text }),
    notes === null
      ? null
      : h(
          "details",
          { class: "update-notes" },
          h("summary", { textContent: "변경 사항" }),
          h("pre", { textContent: notes }),
        ),
    status === null ? null : h("p", { role: "status", textContent: status }),
    h(
      "div",
      { class: "modal-buttons" },
      ...buttons.map(({ label, does, primary }) => {
        const b = h("button", { textContent: label, class: primary ? "primary" : "" });
        if (primary) b.dataset.autofocus = "";
        b.disabled = working(stage);
        b.addEventListener("click", act[does]);
        return b;
      }),
    ),
  ].filter((each) => each !== null);
}
