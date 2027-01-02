import {
  Alert,
  Button,
  Dialog,
  Segment,
  SegmentedControl,
  VirtualList,
  type VirtualListHandle,
} from "@develma/ui";
import { useEffect, useRef, useState } from "react";

import type { Version } from "../backend/types";
import { editorText } from "../core/codec";
import type { LineDiff } from "../core/line-diff";
import { clockLabel, snapshotTime } from "../core/when";
import { openVersions as plainOpenVersions, versionLabel, type Current } from "../ui/versions";
import { ask } from "./ask";
import { Diff, diffNote, useLineDiff } from "./line-diff";
import { type Store, useStore } from "./store";

type Picked = { snapshot: string; text: string };

/** 「어제 18:10」; the row's tooltip has the whole of it, to the second and up to when it stayed. */
function label(version: Version): string {
  const time = snapshotTime(version.snapshot);
  return time === null ? version.snapshot : clockLabel(time);
}

/** 「전체 내용」 draws this much of a version: a page of a million characters takes a third of a second
 * to lay out, one of seven million three. */
const MAX_DRAWN = 1_000_000;

/** What restoring would do, before it is pressed. */
function outcome(diff: LineDiff | null): string {
  if (!diff) return "메모가 커서 변경 내용을 표시하지 않습니다";
  if (diff.added + diff.removed === 0) return "현재 내용과 같습니다";
  const lines = [
    diff.added > 0 && `${diff.added.toLocaleString()}줄 추가`,
    diff.removed > 0 && `${diff.removed.toLocaleString()}줄 삭제`,
  ];
  const note = diffNote(diff);
  return `복원하면 ${lines.filter(Boolean).join(", ")}${note && ` · ${note}`}`;
}

function Versions({
  versions,
  read,
  current,
  answer,
}: {
  versions: Version[];
  read: (version: Version) => Promise<string>;
  /** The memo as it is now: another app may write it while the window is open. */
  current: Store<Current>;
  answer: (picked: Picked | null) => void;
}) {
  const now = useStore(current);
  const [at, setAt] = useState(versions[0].snapshot);
  const [view, setView] = useState<"changes" | "whole">("changes");
  /** What `read` said of the version at `snapshot`. */
  const [got, setGot] = useState<{ snapshot: string; text?: string; error?: string } | null>(null);
  const list = useRef<VirtualListHandle>(null);
  useEffect(() => {
    // A slow read of an earlier pick must not overwrite a later one's text.
    let latest = true;
    const version = versions.find((each) => each.snapshot === at)!;
    read(version).then(
      (text) => latest && setGot({ snapshot: at, text: editorText(text) }),
      (error: unknown) =>
        latest &&
        setGot({ snapshot: at, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      latest = false;
    };
  }, [at, versions, read]);
  // A frame later: the dialog takes the keys first.
  useEffect(() => {
    const frame = requestAnimationFrame(() => list.current?.focus(versions[0].snapshot));
    return () => cancelAnimationFrame(frame);
  }, [versions]);
  const shown = got?.snapshot === at ? got : null;
  const text = shown?.text;
  const diff = useLineDiff(now.text, text ?? null);
  const differs = text !== undefined && text !== now.text;
  const whole = view === "whole" || (differs && diff === null);
  const restore = () => {
    if (differs) answer({ snapshot: at, text });
  };
  // The memo is no text any more: nothing could be restored into it. A turn later, as React does
  // not take a root away while it draws it.
  useEffect(() => {
    if (now.text === null) queueMicrotask(() => answer(null));
  }, [now.text, answer]);
  return (
    <Dialog
      isOpen
      size="2xl"
      title={`‘${now.name}’ 이전 버전`}
      onOpenChange={() => answer(null)}
      footer={
        <>
          <Button color="neutral" onClick={() => answer(null)}>
            취소
          </Button>
          <Button disabled={!differs} onClick={restore}>
            이 버전 복원
          </Button>
        </>
      }
    >
      <div
        className="tn-versions"
        // The list takes Escape to let go of what is picked, which here is always one: it would
        // never reach the window.
        onKeyDownCapture={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) answer(null);
        }}
      >
        <VirtualList
          ref={list}
          label="버전"
          className="tn-version-list"
          items={versions}
          getKey={(version) => version.snapshot}
          getText={label}
          selectionMode="single"
          selectionBehavior="replace"
          selectedKeys={[at]}
          onSelectionChange={(keys) => {
            const [key] = keys === "all" ? [] : keys;
            if (key !== undefined) setAt(String(key));
          }}
          // Enter restores the version shown. A double click, the part's other way to open a row,
          // only picks it.
          onAction={() => {
            if (window.event instanceof KeyboardEvent) restore();
          }}
        >
          {(version) => <span title={versionLabel(version)}>{label(version)}</span>}
        </VirtualList>
        {shown?.error === undefined ? (
          <div className="tn-version-side">
            <div className="tn-version-head">
              <SegmentedControl
                size="sm"
                aria-label="보기"
                value={view}
                onChange={(key) => setView(key as typeof view)}
              >
                <Segment value="changes">변경 내용</Segment>
                <Segment value="whole">전체 내용</Segment>
              </SegmentedControl>
              <p className="tn-note" role="status">
                {text !== undefined && outcome(diff)}
              </p>
            </div>
            {whole || diff === null ? (
              <div className="tn-version-text" tabIndex={0} role="group" aria-label="전체 내용">
                <pre>{whole && text?.slice(0, MAX_DRAWN)}</pre>
                {whole && text !== undefined && text.length > MAX_DRAWN && (
                  <p className="tn-note">
                    앞부분 {MAX_DRAWN.toLocaleString()}자만 표시했습니다. 복원하면 전체가
                    돌아옵니다.
                  </p>
                )}
              </div>
            ) : (
              <Diff
                diff={diff}
                label="변경 내용"
                addedLabel="복원하면 추가되는 줄"
                removedLabel="복원하면 삭제되는 줄"
                emptyLabel="현재 내용과 같습니다"
              />
            )}
          </div>
        ) : (
          <div className="tn-version-text">
            <Alert color="danger">{shown.error}</Alert>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** `openVersions` of src/ui/versions.ts drawn with React. */
export const openVersions = (
  versions: Version[],
  read: (version: Version) => Promise<string>,
  current: Store<Current>,
): Promise<Picked | null> =>
  ask<Picked | null>(
    (answer) => <Versions {...{ versions, read, current, answer }} />,
    () => plainOpenVersions(versions, read, current),
  );
