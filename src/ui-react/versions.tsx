import { Alert, Button, Dialog, VirtualList, type VirtualListHandle } from "@develma/ui";
import { useEffect, useRef, useState } from "react";

import type { Version } from "../backend/types";
import { openVersions as plainOpenVersions, versionLabel } from "../ui/versions";
import { ask } from "./ask";

type Picked = { snapshot: string; text: string };

function Versions({
  versions,
  read,
  answer,
}: {
  versions: Version[];
  read: (version: Version) => Promise<string>;
  answer: (picked: Picked | null) => void;
}) {
  const [at, setAt] = useState(versions[0].snapshot);
  /** What `read` said of the version at `snapshot`. */
  const [got, setGot] = useState<{ snapshot: string; text?: string; error?: string } | null>(null);
  const list = useRef<VirtualListHandle>(null);
  useEffect(() => {
    // A slow read of an earlier pick must not overwrite a later one's text.
    let current = true;
    const version = versions.find((each) => each.snapshot === at)!;
    read(version).then(
      (text) => current && setGot({ snapshot: at, text }),
      (error: unknown) =>
        current &&
        setGot({ snapshot: at, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [at, versions, read]);
  // A frame later: the dialog takes the keys first.
  useEffect(() => {
    const frame = requestAnimationFrame(() => list.current?.focus(versions[0].snapshot));
    return () => cancelAnimationFrame(frame);
  }, [versions]);
  const shown = got?.snapshot === at ? got : null;
  const restore = () => {
    if (shown?.text !== undefined) answer({ snapshot: at, text: shown.text });
  };
  return (
    <Dialog
      isOpen
      size="2xl"
      title="이전 버전"
      onOpenChange={() => answer(null)}
      footer={
        <>
          <Button color="neutral" onClick={() => answer(null)}>
            취소
          </Button>
          <Button disabled={shown?.text === undefined} onClick={restore}>
            이 버전 복원
          </Button>
        </>
      }
    >
      <div className="tn-versions">
        <VirtualList
          ref={list}
          label="버전"
          className="tn-version-list"
          items={versions}
          getKey={(version) => version.snapshot}
          getText={versionLabel}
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
          {versionLabel}
        </VirtualList>
        {shown?.error === undefined ? (
          <pre className="tn-version-text">{shown?.text}</pre>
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
): Promise<Picked | null> =>
  ask<Picked | null>(
    (answer) => <Versions {...{ versions, read, answer }} />,
    () => plainOpenVersions(versions, read),
  );
