import {
  Alert,
  Badge,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Kbd,
  Menu,
  MenuItem,
  ReorderList,
  SystemIcon,
  TextInput,
  useConfirm,
} from "@develma/ui";
import { useRef, useState } from "react";

import type { Backend, WorkspaceListItem } from "../../backend/types";
import {
  keysOf,
  OPEN_WORKSPACE_NOTE,
  trashWorkspaceDetail,
  trashWorkspaceQuestion,
} from "../../ui/workspace-settings";
import { useStore } from "../store";
import type { WorkspaceStore } from "./workspace-store";

const nameOf = (item: WorkspaceListItem) => item.name.normalize("NFC");

/** What else can be done to a workspace. Each opens a dialog, which waits for the menu to be gone: it
 * gives the keys back to the button as it closes, and would take them from the dialog. */
function WorkspaceMenu(props: {
  name: string;
  disabled: boolean;
  onRename: () => void;
  onTrash: () => void;
}) {
  const { name, disabled, onRename, onTrash } = props;
  const picked = useRef<(() => void) | null>(null);
  return (
    <Menu
      placement="bottom end"
      trigger={
        <IconButton
          size="sm"
          label={`${name} 메뉴`}
          disabled={disabled}
          icon={<SystemIcon name="more" />}
        />
      }
      onAfterClose={() => {
        picked.current?.();
        picked.current = null;
      }}
    >
      <MenuItem onAction={() => (picked.current = onRename)}>이름 바꾸기…</MenuItem>
      <MenuItem color="danger" onAction={() => (picked.current = onTrash)}>
        휴지통으로 이동…
      </MenuItem>
    </Menu>
  );
}

export function Workspaces({ backend, store }: { backend: Backend; store: WorkspaceStore }) {
  const { items, problem } = useStore(store);
  const confirm = useConfirm();
  /** The order a drag would leave, while there is one. */
  const [preview, setPreview] = useState<WorkspaceListItem[] | null>(null);
  const [renaming, setRenaming] = useState<{ item: WorkspaceListItem; typed: string } | null>(null);

  const trash = (item: WorkspaceListItem) =>
    store.change(async () => {
      const memos = await backend.workspaceMemoCount(item.path);
      const sure = await confirm({
        tone: "danger",
        title: trashWorkspaceQuestion(nameOf(item)),
        description: trashWorkspaceDetail(memos),
        confirmLabel: "휴지통으로 이동",
      });
      if (sure) await backend.trashWorkspace(item.path);
    });
  const rename = async () => {
    if (!renaming) return;
    const { item } = renaming;
    const typed = renaming.typed.trim();
    if (typed !== "" && typed !== nameOf(item))
      await store.change(() => backend.renameWorkspace(item.path, renaming.typed));
  };

  if (items === null) return problem ? <Alert color="danger">{problem}</Alert> : null;
  const shown = preview ?? items;
  const keys = keysOf(shown);
  return (
    <>
      {problem ? (
        <Alert color="danger" live="polite">
          {problem}
        </Alert>
      ) : null}
      <ReorderList
        label="워크스페이스 순서"
        items={items}
        getKey={(item) => item.path}
        getText={nameOf}
        // With no ID the order file cannot name it: it stays last.
        isFixed={(item) => !item.orderable}
        onReorderPreview={setPreview}
        onReorder={(next) => void store.reorder(next)}
        emptyState={<EmptyState title="워크스페이스가 없습니다" />}
      >
        {(item) => {
          const name = nameOf(item);
          const key = keys[shown.indexOf(item)];
          return (
            <div className="tn-workspace">
              <span className="tn-workspace-name">{name}</span>
              {item.open ? <Badge color="info">열림</Badge> : null}
              {key ? <Kbd keys={[...key]} separator="" size="sm" /> : null}
              {/* With no ID the order file cannot name it. */}
              <Checkbox
                name="workspaceHidden"
                isSelected={item.hidden}
                isDisabled={!item.orderable}
                onChange={(hidden) => void store.hide(item.path, hidden)}
              >
                {/* Every box says 「숨김」: the name tells a screen reader whose it is. */}
                <span className="tn-unseen">{name}</span> 숨김
              </Checkbox>
              <WorkspaceMenu
                name={name}
                disabled={item.open}
                onRename={() => setRenaming({ item, typed: name })}
                onTrash={() => void trash(item)}
              />
            </div>
          );
        }}
      </ReorderList>
      {items.some((item) => item.open) ? <p className="tn-note">{OPEN_WORKSPACE_NOTE}</p> : null}
      <ConfirmDialog
        isOpen={renaming !== null}
        onOpenChange={() => setRenaming(null)}
        title="워크스페이스 이름 바꾸기"
        confirmLabel="이름 바꾸기"
        onConfirm={rename}
      >
        <TextInput
          aria-label="워크스페이스 이름"
          spellCheck={false}
          value={renaming?.typed ?? ""}
          onFocus={(event) => event.target.select()}
          onChange={(event) =>
            renaming && setRenaming({ item: renaming.item, typed: event.target.value })
          }
        />
      </ConfirmDialog>
    </>
  );
}
