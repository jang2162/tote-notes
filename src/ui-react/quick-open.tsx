import { CommandItem, CommandPalette } from "@develma/ui";
import { useContext, useEffect, useMemo, useState } from "react";
import { AutocompleteStateContext } from "react-aria-components";

import {
  quickOpen as plainQuickOpen,
  COMMAND_PREFIX,
  type QuickOpenChoice,
  type QuickOpenSource,
} from "../ui/quick-open";
import { boldRuns, FileIndex, rankCommands } from "../ui/quick-open-match";
import { ask } from "./ask";
import { usePaletteKeys } from "./palette-keys";

function Marked({ text, indices }: { text: string; indices: readonly number[] }) {
  return (
    <span data-quick-name>
      {boldRuns(text, indices).map(({ text: run, bold }, at) =>
        bold ? <b key={at}>{run}</b> : <span key={at}>{run}</span>,
      )}
    </span>
  );
}

/** The rows in the app's own order (`FileIndex`, `rankCommands`). The part filters what it is given
 * by the typed text once more: each row carries it as a keyword.
 * TODO(develma-ui): gone once `CommandPalette` hands out what is typed and can be told not to
 * filter; 0.11.0 does neither. */
function Rows({
  source,
  files,
  choose,
}: {
  source: QuickOpenSource;
  files: FileIndex;
  choose: (choice: QuickOpenChoice) => void;
}) {
  const typed = useContext(AutocompleteStateContext)?.inputValue ?? "";
  if (typed.startsWith(COMMAND_PREFIX))
    return rankCommands(source.commands, typed.slice(COMMAND_PREFIX.length)).map((row) => (
      <CommandItem
        key={row.id}
        id={row.id}
        keywords={[typed]}
        shortcut={row.keys || undefined}
        onAction={() => choose({ kind: "command", id: row.id })}
      >
        <Marked text={row.label} indices={row.indices} />
        <span className="tn-detail">{row.menu}</span>
      </CommandItem>
    ));
  return files.rank(typed).map((row) => {
    const key = row.kind === "memo" ? row.id : row.path;
    const choice: QuickOpenChoice =
      row.kind === "memo" ? { kind: "memo", id: row.id } : { kind: "external", path: row.path };
    return (
      <CommandItem key={key} id={key} keywords={[typed]} onAction={() => choose(choice)}>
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
  usePaletteKeys(0);
  const [externals, setExternals] = useState<readonly string[]>([]);
  useEffect(() => {
    source.externals.then(setExternals, (error: unknown) => console.warn(error));
  }, [source]);
  const files = useMemo(() => {
    const index = new FileIndex(source.memos);
    index.setExternals(externals);
    return index;
  }, [source, externals]);
  return (
    <CommandPalette
      isOpen
      shortcut={null}
      aria-label="빠른 열기"
      placeholder="메모 이름, 명령은 > 입력"
      onOpenChange={() => answer(null)}
    >
      <Rows {...{ source, files }} choose={answer} />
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
