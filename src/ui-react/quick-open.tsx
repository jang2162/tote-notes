import { CommandItem, CommandPalette, RelativeTime } from "@develma/ui";
import { useEffect, useMemo, useState } from "react";

import type { MemoInfo } from "../backend/types";
import { viewedAt } from "../ui/memo-order";
import {
  quickOpen as plainQuickOpen,
  COMMAND_PREFIX,
  type QuickOpenChoice,
  type QuickOpenSource,
} from "../ui/quick-open";
import { boldRuns, FileIndex, rankCommands } from "../ui/quick-open-match";
import { ask } from "./ask";

function Marked({ text, indices }: { text: string; indices: readonly number[] }) {
  return (
    <span data-quick-name>
      {boldRuns(text, indices).map(({ text: run, bold }, at) =>
        bold ? <b key={at}>{run}</b> : <span key={at}>{run}</span>,
      )}
    </span>
  );
}

/** The rows in the app's own order (`FileIndex`, `rankCommands`), which the part is told to keep. */
function Rows({
  source,
  memos,
  files,
  typed,
  choose,
}: {
  source: QuickOpenSource;
  memos: ReadonlyMap<string, MemoInfo>;
  files: FileIndex;
  typed: string;
  choose: (choice: QuickOpenChoice) => void;
}) {
  if (typed.startsWith(COMMAND_PREFIX))
    return rankCommands(source.commands, typed.slice(COMMAND_PREFIX.length)).map((row) => (
      <CommandItem
        key={row.id}
        id={row.id}
        shortcut={row.keys || undefined}
        end={row.menu}
        onAction={() => choose({ kind: "command", id: row.id })}
      >
        <Marked text={row.label} indices={row.indices} />
      </CommandItem>
    ));
  const seen = (id: string) => {
    const memo = memos.get(id);
    return memo && <RelativeTime value={viewedAt(memo)} />;
  };
  return files.rank(typed).map((row) => {
    const key = row.kind === "memo" ? row.id : row.path;
    const choice: QuickOpenChoice =
      row.kind === "memo" ? { kind: "memo", id: row.id } : { kind: "external", path: row.path };
    return (
      <CommandItem
        key={key}
        id={key}
        // Last on show: what the rows are in the order of, before anything is typed.
        end={row.kind === "memo" ? seen(row.id) : undefined}
        onAction={() => choose(choice)}
      >
        <Marked text={row.name} indices={row.indices} />
        {row.kind === "external" ? <span className="tn-detail">{row.dir}</span> : null}
      </CommandItem>
    );
  });
}

function QuickOpen({
  source,
  answer,
}: {
  source: QuickOpenSource;
  answer: (choice: QuickOpenChoice | null) => void;
}) {
  const [typed, setTyped] = useState("");
  const [externals, setExternals] = useState<readonly string[]>([]);
  useEffect(() => {
    source.externals.then(setExternals, (error: unknown) => console.warn(error));
  }, [source]);
  const files = useMemo(() => {
    const index = new FileIndex(source.memos);
    index.setExternals(externals);
    return index;
  }, [source, externals]);
  const memos = useMemo(() => new Map(source.memos.map((memo) => [memo.id, memo])), [source]);
  return (
    <CommandPalette
      isOpen
      shortcut={null}
      aria-label="빠른 열기"
      placeholder="메모 이름, 명령은 > 입력"
      filter="none"
      inputValue={typed}
      onInputChange={setTyped}
      onOpenChange={() => answer(null)}
    >
      <Rows {...{ source, memos, files, typed }} choose={answer} />
    </CommandPalette>
  );
}

/** `quickOpen` of src/ui/quick-open.ts drawn with React. */
export const quickOpen = (source: QuickOpenSource): Promise<QuickOpenChoice | null> =>
  ask<QuickOpenChoice | null>(
    (answer) => <QuickOpen {...{ source, answer }} />,
    () => plainQuickOpen(source),
    { commandSearch: "빠른 열기" },
  );
