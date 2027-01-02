import { DiffView, type DiffRow } from "@develma/ui";
import { useMemo } from "react";

import { diffLines, MAX_COMPARED, type LineDiff } from "../core/line-diff";

/** `from` and `to` line by line; null while either is not in, or too long (`MAX_COMPARED`). */
export function useLineDiff(from: string | null, to: string | null): LineDiff | null {
  return useMemo(
    () => (from === null || to === null || tooLong(from, to) ? null : diffLines(from, to)),
    [from, to],
  );
}

export const tooLong = (...texts: string[]) => texts.some((text) => text.length > MAX_COMPARED);

/** What the rows cannot say of themselves. */
export function diffNote(diff: LineDiff): string {
  if (diff.spacesOnly) return "공백만 다릅니다";
  return diff.whole ? "차이가 많아 바뀐 구간을 통째로 표시합니다" : "";
}

/** The rows of `diff`, in a box that scrolls and takes the keys for it. */
export function Diff({
  diff,
  label,
  addedLabel,
  removedLabel,
  emptyLabel,
}: {
  diff: LineDiff;
  label: string;
  addedLabel: string;
  removedLabel: string;
  emptyLabel: string;
}) {
  const rows = useMemo(() => {
    const drawn = diff.rows.map((row): DiffRow =>
      "count" in row ? { kind: "gap", text: `바뀌지 않은 ${row.count.toLocaleString()}줄` } : row,
    );
    if (diff.hidden > 0)
      drawn.push({
        kind: "gap",
        text: `바뀐 줄 ${diff.hidden.toLocaleString()}개는 표시하지 않았습니다`,
      });
    return drawn;
  }, [diff]);
  return (
    <DiffView
      className="tn-diff"
      rows={rows}
      tabIndex={0}
      aria-label={label}
      addedLabel={addedLabel}
      removedLabel={removedLabel}
      unchangedLabel="그대로인 줄"
      emptyLabel={emptyLabel}
    />
  );
}
