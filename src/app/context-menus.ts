// The items of the memo row's, the tab's and the trashed row's context menus, each decided in one
// function: a wider selection (several memos at once) widens these (conveniences spec 「메뉴」).

import {
  MENU_SEPARATOR,
  type MemoInfo,
  type PopupMenuItem,
  type WorkspaceListItem,
} from "../backend/types";

export const RENAME = "rename";
export const PIN = "pin";
export const DUPLICATE = "duplicate";
export const REVEAL_IN_FINDER = "reveal-in-finder";
export const COPY_PATH = "copy-path";
export const VERSIONS = "versions";
export const TRASH = "trash";
export const RESTORE = "restore";
export const PURGE = "purge";
/** The submenu's own id is never picked; its items are `move-to:<workspace path>`. */
export const MOVE_TO = "move-to";
const MOVE_TO_PREFIX = `${MOVE_TO}:`;

const VERSIONS_ITEM: PopupMenuItem = { id: VERSIONS, text: "이전 버전…" };

/** Where a memo of the workspace at `current` can move: the workspaces the switcher shows, in its
 * order, but this one. */
export function moveTargets(list: WorkspaceListItem[], current: string): WorkspaceListItem[] {
  return list
    .filter((item) => !item.missing && !item.hidden && item.path !== current)
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
}

/** The workspace a pick of the move submenu names, else `null`. */
export function movePick(picked: string | null): string | null {
  return picked?.startsWith(MOVE_TO_PREFIX) ? picked.slice(MOVE_TO_PREFIX.length) : null;
}

/** Whether 「맨 위에 고정」 is the pin item for `infos`: unless every one of them is pinned already
 * (list keyboard spec 「문맥 메뉴」). */
export function pinsAll(infos: readonly MemoInfo[]): boolean {
  return !infos.every((info) => info.pinned);
}

/** A memo row's menu, for the rows picked. With no workspace to move to, the move item is left
 * out; with several picked, so are the items for one memo alone (list keyboard spec 「문맥 메뉴」). */
export function memoRowMenu(
  infos: readonly MemoInfo[],
  targets: WorkspaceListItem[],
): PopupMenuItem[] {
  const move: PopupMenuItem[] = targets.length
    ? [
        {
          id: MOVE_TO,
          text: "다른 워크스페이스로 이동",
          items: targets.map((item) => ({
            id: `${MOVE_TO_PREFIX}${item.path}`,
            text: item.name.normalize("NFC"),
          })),
        },
      ]
    : [];
  const one = infos.length === 1;
  return [
    ...(one ? [{ id: RENAME, text: "이름 바꾸기…" }] : []),
    { id: PIN, text: pinsAll(infos) ? "맨 위에 고정" : "고정 해제" },
    ...(one ? [VERSIONS_ITEM] : []),
    { id: DUPLICATE, text: "복제" },
    ...move,
    ...(one
      ? [
          MENU_SEPARATOR,
          { id: REVEAL_IN_FINDER, text: "Finder에서 보기" },
          { id: COPY_PATH, text: "경로 복사" },
        ]
      : []),
    MENU_SEPARATOR,
    { id: TRASH, text: "휴지통으로 이동" },
  ];
}

/** What a tab's menu has after its splits and its move to a new window: a memo's versions and its
 * copy, then the file's place, for every kind of tab. */
export function tabFileItems(kind: "memo" | "external" | "trashed"): PopupMenuItem[] {
  return [
    MENU_SEPARATOR,
    ...(kind === "memo" ? [VERSIONS_ITEM, { id: DUPLICATE, text: "복제" }] : []),
    { id: REVEAL_IN_FINDER, text: "Finder에서 보기" },
    { id: COPY_PATH, text: "경로 복사" },
  ];
}

/** What the ⋯ menu at the end of a pane's tab bar is about: the pane's active tab. */
export interface PaneMenuTab {
  kind: "memo" | "external" | "trashed";
  /** Its text is on show where 찾기 finds: in the editor, or the large text viewer. */
  finds: boolean;
  /** Its text is in the editor, to be changed. */
  edits: boolean;
  /** It is open as text, in the editor or a preview: a memo open so has versions. */
  text: boolean;
}

/** The names of the app commands in it, for a window that could not read the shortcut table: the
 * menu bar's (`COMMANDS` in src-tauri/src/shortcuts.rs; the test holds them against its table). */
export const COMMAND_NAMES: Record<string, string> = {
  find: "찾기…",
  replace: "바꾸기…",
  versions: "이전 버전…",
  rename: "이름 바꾸기…",
  "split-pane": "오른쪽으로 분할",
  "split-pane-down": "아래로 분할",
  "move-tab-to-new-window": "탭을 새 창으로 이동",
};

/** The ⋯ menu: what the menu bar and the tab's own menu have for the tab, in one place. What the
 * tab has no use for is left out. `command` makes the item of an app command, with the name and the
 * shortcut the menu bar has for it. */
export function paneMenu(
  tab: PaneMenuTab,
  command: (id: string) => PopupMenuItem,
): PopupMenuItem[] {
  const memo = tab.kind === "memo";
  const groups = [
    [...(tab.finds ? [command("find")] : []), ...(tab.edits ? [command("replace")] : [])],
    memo ? [...(tab.text ? [command(VERSIONS)] : []), command(RENAME)] : [],
    [
      command("split-pane"),
      command("split-pane-down"),
      // A trashed memo's tab stays in this window.
      ...(tab.kind === "trashed" ? [] : [command("move-tab-to-new-window")]),
    ],
    [
      { id: REVEAL_IN_FINDER, text: "Finder에서 보기" },
      { id: COPY_PATH, text: "경로 복사" },
    ],
    memo ? [{ id: TRASH, text: "휴지통으로 이동" }] : [],
  ];
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, at) => (at > 0 ? [MENU_SEPARATOR, ...group] : group));
}

/** A trashed row's menu, for `count` rows picked: Finder is for one alone. */
export function trashRowMenu(count = 1): PopupMenuItem[] {
  return [
    { id: RESTORE, text: "복원" },
    ...(count === 1 ? [{ id: REVEAL_IN_FINDER, text: "Finder에서 보기" }] : []),
    MENU_SEPARATOR,
    { id: PURGE, text: "영구 삭제" },
  ];
}

/** `name` with 「으로」 after a final consonant other than ㄹ, else 「로」: 「회사로」, 「업무로」,
 * 「메일함으로」. A name that does not end in Hangul gets 「(으)로」, which reads right either
 * way. */
export function withRo(name: string): string {
  const last = name.normalize("NFC").at(-1) ?? "";
  const code = last.codePointAt(0) ?? 0;
  if (code < 0xac00 || code > 0xd7a3) return `${name}(으)로`;
  const final = (code - 0xac00) % 28;
  // 0: no final consonant; 8: ㄹ.
  return final === 0 || final === 8 ? `${name}로` : `${name}으로`;
}
