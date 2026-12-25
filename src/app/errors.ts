import { errorCode, type BackendErrorCode } from "../backend/types";

/** Codes with a sentence for the status bar; the rest show their message. */
export const ERROR_TEXT: Partial<Record<BackendErrorCode, string>> = {
  "already-exists": "같은 이름이 이미 있습니다",
  "invalid-name": "사용할 수 없는 이름입니다",
  "not-found": "파일을 찾을 수 없습니다",
  "unknown-memo": "메모를 찾을 수 없습니다",
  "not-text": "텍스트로 열 수 없는 파일입니다",
  "too-large": "100MB가 넘어 편집기로 열 수 없습니다",
  "already-installed": "이미 설치된 확장입니다",
  "not-a-workspace": "워크스페이스가 아닌 폴더입니다",
  "invalid-extension": "확장 패키지를 불러오지 못했습니다",
  "window-busy": "탭을 이동하지 못했습니다. 창을 닫거나 전환하는 중입니다.",
  "workspace-open":
    "열려 있는 워크스페이스입니다. 창을 닫거나 다른 워크스페이스로 전환한 뒤 다시 시도하세요.",
  "workspace-opening":
    "이동하지 못했습니다. 워크스페이스를 여는 중입니다. 창이 열리면 다시 시도하세요.",
};

/** Codes whose message is the only word on the cause (a full disk, a refused permission): the
 * sentence leads and the message follows it, as the system worded it. `io` is the native side's
 * code for everything it has no other for (`io_code` in src-tauri/src/app/commands.rs) — a tab
 * another window would not take as much as a write that failed — so its sentence names no file. */
export const ERROR_LEAD: Partial<Record<BackendErrorCode, string>> = {
  io: "작업을 완료하지 못했습니다",
};

export function describeError(err: unknown): string {
  const code = errorCode(err);
  const text = code ? ERROR_TEXT[code] : undefined;
  if (text) return text;
  const message = err instanceof Error ? err.message : String(err);
  const lead = code ? ERROR_LEAD[code] : undefined;
  return `${lead ?? "오류"}: ${message}`;
}
