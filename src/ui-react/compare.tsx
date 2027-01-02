import { Alert, Button, Dialog } from "@develma/ui";
import { useEffect, useState } from "react";

import type { Kept } from "../app/docs";
import type { ComparedView } from "../ui/compare";
import { ask } from "./ask";
import { Diff, diffNote, useLineDiff } from "./line-diff";
import { type Store, useStore } from "./store";

function Compare({
  compared,
  pick,
  close,
}: {
  compared: Store<ComparedView>;
  pick: (side: Kept) => Promise<boolean>;
  close: () => void;
}) {
  const { name, mine, theirs, sameFormat, again, over } = useStore(compared);
  const [busy, setBusy] = useState(false);
  const diff = useLineDiff(mine, theirs.text)!;
  // A turn later: React does not take a root away while it draws it.
  useEffect(() => {
    if (over) queueMicrotask(close);
  }, [over, close]);
  const answer = (side: Kept) => {
    setBusy(true);
    // Not taken: the file holds another text by now, and the window shows that one next.
    void pick(side).then((taken) => (taken ? close() : setBusy(false)));
  };
  const same = diff.added + diff.removed === 0;
  return (
    <Dialog
      isOpen
      size="2xl"
      title={`‘${name}’ 비교`}
      className="tn-compare"
      onOpenChange={close}
      footer={
        <>
          <Button color="neutral" className="tn-apart" autoFocus onClick={close}>
            닫기
          </Button>
          <Button color="neutral" disabled={busy} onClick={() => answer("disk")}>
            파일 버전 사용
          </Button>
          <Button color="neutral" disabled={busy} onClick={() => answer("mine")}>
            내 변경 사항 사용
          </Button>
        </>
      }
    >
      <div className="tn-compare-body">
        {again && (
          <Alert color="warn">
            비교하는 동안 파일이 다시 변경되어 새 내용으로 바꿨습니다. 다시 확인하세요.
          </Alert>
        )}
        <p className="tn-legend" role="status">
          {diff.removed > 0 && (
            <span>
              <span className="tn-mark tn-minus" aria-hidden>
                −
              </span>
              내 변경 사항에만 있는 {diff.removed.toLocaleString()}줄
            </span>
          )}
          {diff.added > 0 && (
            <span>
              <span className="tn-mark tn-plus" aria-hidden>
                +
              </span>
              파일에만 있는 {diff.added.toLocaleString()}줄
            </span>
          )}
          {same
            ? sameFormat
              ? "두 내용이 같습니다"
              : "내용은 같고 줄바꿈 형식만 다릅니다"
            : diffNote(diff)}
        </p>
        <Diff
          diff={diff}
          label="비교"
          addedLabel="파일에만 있는 줄"
          removedLabel="내 변경 사항에만 있는 줄"
          emptyLabel="다른 줄이 없습니다"
        />
        <p className="tn-note">어느 쪽을 선택해도 ⌘Z로 되돌릴 수 있습니다.</p>
      </div>
    </Dialog>
  );
}

/** 「비교…」 of a conflict: both texts line by line, and the banner's two answers under them. `pick`
 * says whether the answer was taken. */
export const openCompare = (
  compared: Store<ComparedView>,
  pick: (side: Kept) => Promise<boolean>,
): Promise<void> =>
  ask<void>(
    (answer) => <Compare {...{ compared, pick, close: answer }} />,
    // The banner still asks, and has the answers.
    async () => {},
  );
