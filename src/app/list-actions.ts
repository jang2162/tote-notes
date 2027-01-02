// What the memo list's and the trash list's menus and keys say when they act on several rows at
// once (docs/superpowers/specs/2026-11-14-tote-notes-list-keyboard-design.md 「문맥 메뉴」).

import { withRo } from "./context-menus";
import { displayName } from "./docs";

/** How one memo's move to the trash went: moved here, kept because its tab could not be saved
 * (the status bar said so), or neither — gone already, closed meanwhile, or handed to the window
 * holding it. */
export type TrashOutcome = "trashed" | "unsaved" | "other";

/** How one memo's move to another workspace went, as `TrashOutcome` goes. */
export type MoveOutcome = "moved" | "kept" | "other";

export interface Said {
  text: string;
  tone: "normal" | "error";
}

export const purgeManyQuestion = (count: number) => `메모 ${count}개를 영구 삭제할까요?`;
export const duplicatedManyText = (count: number) => `${count}개를 복제했습니다`;

/** `went` is in the trash now, and `unsaved` memos are not for want of a save. One of those alone has
 * said so itself; with none moved there is nothing to add. */
export function trashSummary(went: readonly { file: string }[], unsaved: number): Said | null {
  if (went.length === 0) return null;
  const what = went.length === 1 ? `‘${displayName(went[0].file)}’ 메모를` : `${went.length}개를`;
  const text = `${what} 휴지통으로 이동했습니다`;
  if (unsaved === 0) return { text, tone: "normal" };
  return { text: `${text}. ${unsaved}개는 저장하지 못해 이동하지 않았습니다.`, tone: "error" };
}

/** What 「되돌리기」 has to say: each memo back, by the name it had and the one it has now, and how many
 * were not in the trash any more. Nothing when all are back as they were: the list shows them. */
export function untrashSummary(
  back: readonly (readonly [had: string, has: string])[],
  missing: number,
): string | null {
  const said: string[] = [];
  const renamed = back.filter(([had, has]) => had !== has);
  if (renamed.length === 1)
    said.push(`이름이 같은 메모가 있어 ‘${displayName(renamed[0][1])}’ 이름으로 복원했습니다`);
  else if (renamed.length > 1)
    said.push(`이름이 같은 메모가 있어 ${renamed.length}개는 다른 이름으로 복원했습니다`);
  if (missing > 0)
    said.push(`${back.length > 0 ? `${missing}개는 ` : ""}휴지통에 없어 되돌리지 못했습니다`);
  return said.length > 0 ? said.join(". ") : null;
}

export function moveSummary(outcomes: readonly MoveOutcome[], workspace: string): Said | null {
  const moved = outcomes.filter((each) => each === "moved").length;
  const kept = outcomes.filter((each) => each === "kept").length;
  if (moved === 0) return null;
  const text = `${moved}개를 ${withRo(workspace.normalize("NFC"))} 이동했습니다`;
  if (kept === 0) return { text, tone: "normal" };
  return { text: `${text}. ${kept}개는 이동하지 못했습니다.`, tone: "error" };
}

/** `act` on each of `ids` in turn, the next once the one before is done: one that throws does not
 * stop the rest. The answers of those that did not throw, and the first error. */
export async function eachInTurn<T>(
  ids: readonly string[],
  act: (id: string) => Promise<T>,
): Promise<{ results: T[]; error: unknown }> {
  const results: T[] = [];
  let error: unknown;
  for (const id of ids) {
    try {
      results.push(await act(id));
    } catch (failure) {
      error ??= failure;
    }
  }
  return { results, error };
}
