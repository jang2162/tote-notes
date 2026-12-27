import { errorCode, type Backend, type UpdateOffer } from "../backend/types";

/** Where the update stands, as the dialog shows it. `failed` keeps the step that failed: 「다시
 * 시도」 runs it again — a failed restart does not download the update twice. */
export type Stage =
  | { kind: "ask" }
  | { kind: "downloading"; done: number; total: number | null }
  | { kind: "installing" }
  | { kind: "restarting" }
  | { kind: "failed"; message: string; step: "install" | "restart" }
  | { kind: "busy" }
  | { kind: "elsewhere" }
  | { kind: "installed" }
  /** Offered no more: its channel was left, before or while it was downloaded. */
  | { kind: "gone" };

/** Downloading, installing and restarting are not called off halfway: the buttons are off and
 * Escape does nothing. */
export const working = (stage: Stage) =>
  stage.kind === "downloading" || stage.kind === "installing" || stage.kind === "restarting";

/** Where an offer starts: a window offered an update another is downloading, or one this run
 * installed already (its restart called off), does not download it again. */
function first(offer: UpdateOffer): Stage {
  switch (offer.status) {
    case "available":
      return { kind: "ask" };
    case "installing":
      return { kind: "elsewhere" };
    case "installed":
      return { kind: "installed" };
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The steps of one offered update; `onStage` hears each stage it comes to. `offer` becomes the one
 * found since when that is another version: what is installed is always what was asked about. */
export class UpdateRun {
  stage: Stage;
  private readonly stopListening: () => void;

  constructor(
    private readonly backend: Backend,
    public offer: UpdateOffer,
    private readonly onStage: (stage: Stage) => void,
  ) {
    this.stage = first(offer);
    // 「취소」 to the question about unsaved memos: the update is installed and waits for the
    // next launch, or another press.
    this.stopListening = backend.onRestartOff(() => {
      if (this.stage.kind === "restarting") this.go({ kind: "installed" });
    });
  }

  dispose(): void {
    this.stopListening();
  }

  readonly install = async (): Promise<void> => {
    this.go({ kind: "downloading", done: 0, total: null });
    try {
      await this.backend.installUpdate(this.offer.version, (progress) =>
        this.go(
          progress.kind === "installing"
            ? { kind: "installing" }
            : { kind: "downloading", done: progress.done, total: progress.total },
        ),
      );
    } catch (error) {
      switch (errorCode(error)) {
        case "installing":
          return this.go({ kind: "elsewhere" });
        case "other-update":
          return this.askAnew();
        case "no-update":
          return this.go({ kind: "gone" });
        default:
          return this.go({ kind: "failed", message: messageOf(error), step: "install" });
      }
    }
    await this.restart();
  };

  readonly restart = async (): Promise<void> => {
    this.go({ kind: "restarting" });
    try {
      await this.backend.restartForUpdate();
    } catch (error) {
      this.go(
        errorCode(error) === "busy"
          ? { kind: "busy" }
          : { kind: "failed", message: messageOf(error), step: "restart" },
      );
    }
  };

  /** Another version was found since this one was asked about: the question is about that one. */
  private async askAnew(): Promise<void> {
    const offer = await this.backend.currentUpdate().catch(() => null);
    if (!offer) return this.go({ kind: "gone" });
    this.offer = offer;
    this.go(first(offer));
  }

  private go(stage: Stage): void {
    this.stage = stage;
    this.onStage(stage);
  }
}

export interface StageButton {
  label: string;
  does: "close" | "install" | "restart";
  primary?: boolean;
}

/** What the dialog says at a stage: its line, whether the release notes go under it, how far the
 * work is, and its buttons. */
export interface StageView {
  text: string;
  notes: string | null;
  status: string | null;
  buttons: StageButton[];
}

const MB = 1024 * 1024;

function statusOf(stage: Stage): string | null {
  switch (stage.kind) {
    case "downloading":
      return stage.total
        ? `다운로드 중 ${Math.floor((stage.done / stage.total) * 100)}%`
        : `다운로드 중 ${(stage.done / MB).toFixed(1)} MB`;
    case "installing":
      return "설치 중";
    case "restarting":
      return "저장하고 다시 시작하는 중";
    default:
      return null;
  }
}

export function stageView(offer: UpdateOffer, stage: Stage): StageView {
  const close: StageButton = { label: "닫기", does: "close" };
  const restart: StageButton = { label: "다시 시작", does: "restart", primary: true };
  const say = (text: string, ...buttons: StageButton[]): StageView => ({
    text,
    notes: null,
    status: null,
    buttons,
  });
  switch (stage.kind) {
    case "failed":
      return say(`업데이트하지 못했습니다. ${stage.message}`, close, {
        label: "다시 시도",
        does: stage.step,
        primary: true,
      });
    case "busy":
      return say("다른 창에서 저장하는 중입니다. 잠시 후 다시 시도하세요.", close, restart);
    case "elsewhere":
      return say(`다른 창에서 Tote Notes ${offer.version} 버전을 다운로드하는 중입니다.`, {
        ...close,
        primary: true,
      });
    case "gone":
      return say(
        `업데이트 채널이 변경되어 Tote Notes ${offer.version} 버전을 설치하지 않았습니다. 새 버전은 메뉴의 ‘업데이트 확인…’에서 확인하세요.`,
        { ...close, primary: true },
      );
    case "installed":
      return say("업데이트를 설치했습니다. 다시 시작하면 새 버전이 열립니다.", close, restart);
    default:
      return {
        text: `Tote Notes ${offer.version} 버전이 있습니다. 현재 버전은 ${offer.current}입니다.`,
        notes: offer.notes,
        status: statusOf(stage),
        buttons: [
          { label: "나중에", does: "close" },
          { label: "업데이트하고 다시 시작", does: "install", primary: true },
        ],
      };
  }
}
