import {
  Alert,
  Button,
  Kbd,
  SearchInput,
  SettingsGroup,
  SettingsRow,
  ShortcutInput,
  type ShortcutPress,
  useConfirm,
} from "@develma/ui";
import { useState } from "react";

import type { GlobalShortcutCommand, ShortcutCommand } from "../../backend/types";
import { acceleratorFromEvent, formatAccelerator } from "../../shortcuts/keys";
import { matches } from "../../ui/shortcut-settings";
import { useStore } from "../store";
import { isChanged, rowKey, type RowNote, type ShortcutStore } from "./shortcut-store";

const shown = (accelerator: string | null) =>
  accelerator === null ? "없음" : formatAccelerator(accelerator);

/** 「⇧⌘N」 key by key. */
const keysOf = (accelerator: string): string[] => {
  const [, modifiers, key] = /^([⌃⌥⇧⌘]*)(.*)$/u.exec(formatAccelerator(accelerator))!;
  return [...modifiers, ...(key ? [key] : [])];
};

/** The app's own reading of a key (`acceleratorFromEvent`), so that what is recorded is what the
 * menu takes. */
const read = (press: ShortcutPress): string | null | undefined => {
  const result = acceleratorFromEvent({ ...press, key: "" });
  if (result === "clear") return null;
  return result === null || result === "cancel" ? undefined : result;
};

function Row({
  store,
  scope,
  command,
  note,
  take,
}: {
  store: ShortcutStore;
  scope: "app" | "global";
  command: ShortcutCommand | GlobalShortcutCommand;
  note: RowNote | null;
  take: (accelerator: string | null) => void;
}) {
  const { recording } = useStore(store);
  const key = rowKey(scope, command.id);
  const changed = isChanged(command);
  return (
    <SettingsRow
      label={command.label}
      description={note?.tone === "warning" ? note.text : undefined}
      status={changed ? "changed" : undefined}
      statusLabel={`기본값 ${shown(command.default)}`}
      // The default may be another command's by now: it goes the way a recorded key does.
      onReset={changed ? () => take(command.default) : undefined}
      error={
        note?.tone === "error" ? (
          <span className="tn-clash">
            {note.text}
            {note.swap ? (
              <Button color="neutral" size="sm" onClick={note.swap}>
                덮어쓰기
              </Button>
            ) : null}
          </span>
        ) : undefined
      }
    >
      <ShortcutInput
        className="tn-keys"
        isMac
        value={command.current}
        read={read}
        keysOf={keysOf}
        isRecording={recording === key}
        onRecordingChange={(on) => (on ? store.start(key) : store.stop())}
        onChange={take}
      />
    </SettingsRow>
  );
}

export function Shortcuts({ store }: { store: ShortcutStore }) {
  const { table, global, problem } = useStore(store);
  const [typed, setTyped] = useState("");
  const confirm = useConfirm();
  const query = typed.trim();
  const hit = (label: string, keys: string | null) =>
    matches(query, label, keys === null ? null : formatAccelerator(keys));

  const commands = table?.commands.filter((each) => hit(each.label, each.current)) ?? [];
  // The menus the commands are in, in menu order.
  const menus = [...new Set(commands.map((each) => each.menu))];
  const globals = global?.commands.filter((each) => hit(each.label, each.current)) ?? [];
  const fixed = table?.fixed.filter((each) => hit(each.name, each.accelerator)) ?? [];

  const reset = async () => {
    store.stop();
    if (await confirm({ title: "모든 단축키를 초기화할까요?", confirmLabel: "초기화" }))
      await store.resetAll();
  };
  return (
    <>
      <div className="tn-actions">
        <SearchInput
          name="shortcutSearch"
          className="tn-search"
          aria-label="명령 검색"
          placeholder="명령 검색"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onClear={() => setTyped("")}
        />
        <Button
          color="neutral"
          disabled={!store.changed}
          disabledMode="aria"
          onClick={() => void reset()}
        >
          모두 초기화
        </Button>
      </div>
      {problem ? (
        <Alert color="danger" live="polite">
          {problem}
        </Alert>
      ) : null}
      {globals.length > 0 ? (
        <SettingsGroup
          title={<h2 className="tn-heading">전역 단축키</h2>}
          description="다른 앱을 사용할 때도 작동합니다."
        >
          {globals.map((command) => (
            <Row
              key={command.id}
              scope="global"
              note={store.globalNoteOf(command)}
              take={(keys) => store.takeGlobal(command.id, keys)}
              {...{ store, command }}
            />
          ))}
        </SettingsGroup>
      ) : null}
      {menus.map((menu) => (
        <SettingsGroup key={menu} title={<h2 className="tn-heading">{menu}</h2>}>
          {commands
            .filter((command) => command.menu === menu)
            .map((command) => (
              <Row
                key={command.id}
                scope="app"
                note={store.noteOf(command)}
                take={(keys) => store.take(command.id, keys)}
                {...{ store, command }}
              />
            ))}
        </SettingsGroup>
      ))}
      {fixed.length > 0 ? (
        <SettingsGroup title={<h2 className="tn-heading">변경할 수 없는 단축키</h2>}>
          {fixed.map(({ name, accelerator }) => (
            <SettingsRow key={`${name}${accelerator}`} label={name}>
              <Kbd keys={keysOf(accelerator)} separator="" size="sm" />
            </SettingsRow>
          ))}
        </SettingsGroup>
      ) : null}
      {table && commands.length + globals.length + fixed.length === 0 ? (
        <p className="tn-note">검색 결과가 없습니다</p>
      ) : null}
    </>
  );
}
