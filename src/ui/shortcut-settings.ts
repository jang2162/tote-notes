import {
  errorCode,
  type Backend,
  type GlobalShortcutCommand,
  type GlobalShortcutTable,
  type ShortcutCommand,
  type ShortcutTable,
} from "../backend/types";
import { describeError } from "../app/errors";
import {
  acceleratorFromEvent,
  conflict,
  formatAccelerator,
  sameAccelerator,
  UNNAMED_EDITOR_COMMAND,
} from "../shortcuts/keys";
import { confirm } from "./dialogs";
import { h } from "./dom";

export interface ShortcutsSectionOptions {
  backend: Backend;
  /** Subscribes to config changes; returns the unsubscribe. */
  onConfigChanged: (handler: () => void) => () => void;
}

/** What a row says under it after a key it did not take, or a save that failed. */
type Note =
  | { kind: "taken"; id: string; label: string; accelerator: string }
  | { kind: "fixed"; name: string }
  | { kind: "error"; message: string }
  /** A global row's key an app command has: no swap (global quick note spec 「막는 키」). */
  | { kind: "app"; label: string }
  /** An app row's key a global shortcut has: caught before the menu, in tote too. */
  | { kind: "global"; label: string };

/** What a global row's id is prefixed with where it shares a map with the app commands' ids: the
 * row recording, the notes. */
const GLOBAL = "global:";
const globalKey = (id: string) => `${GLOBAL}${id}`;

type Shortcuts = Record<string, string | null>;

const same = (a: string | null, b: string | null) =>
  a === b || (a !== null && b !== null && sameAccelerator(a, b));
const shown = (accelerator: string | null) =>
  accelerator === null ? "없음" : formatAccelerator(accelerator);
/** What `SettingsPatch.apply` answers when the table the save was made from is out of date
 * (`SHORTCUTS_CHANGED` in src-tauri/src/appdata.rs). */
export const isStale = (error: unknown) =>
  errorCode(error) === "bad-request" &&
  error instanceof Error &&
  error.message === "shortcuts changed";
export const STALE = "저장하지 못했습니다. 다른 창에서 단축키를 변경했습니다. 다시 시도하세요.";
const MODIFIER_SYMBOLS = "⌃⌥⇧⌘";

/** Whether a row whose name is `name` and whose shortcut is `keys` answers `query`: a part of its
 * name, its shortcut as the screen writes it, or modifiers alone (「⌘」) that the shortcut holds.
 * A shortcut is not matched by a part: 「⌘N」 is not ⇧⌘N. */
export function matches(query: string, name: string, keys: string | null): boolean {
  if (!query) return true;
  if (name.toLowerCase().includes(query.toLowerCase())) return true;
  if (keys === null) return false;
  if ([...query].every((char) => MODIFIER_SYMBOLS.includes(char)))
    return [...query].every((char) => keys.includes(char));
  return keys.toUpperCase() === query.toUpperCase();
}

export const masked = (name: string) =>
  name === UNNAMED_EDITOR_COMMAND
    ? "편집기에서는 이 단축키의 원래 기능을 사용할 수 없습니다"
    : `편집기의 ${name} 단축키는 사용할 수 없게 됩니다`;

/** The 단축키 section: every app command with its shortcut, which a click records anew, and the
 * fixed shortcuts below. The map saved is always whole: the commands whose shortcut is not their
 * default (`SettingsPatch.shortcuts`). */
export function shortcutsSection(options: ShortcutsSectionOptions): {
  el: HTMLElement;
  /** Ends a recording and lets go of the keyup of the key that ended one. */
  dispose(): void;
} {
  const { backend } = options;
  let table: ShortcutTable | null = null;
  let global: GlobalShortcutTable | null = null;
  /** The command whose row listens for keys now. */
  let recording: string | null = null;
  const notes = new Map<string, Note>();
  /** The row saved last, whose editor warning is news to read out. */
  let announced: string | null = null;
  /** What the rows were last drawn from: a table read again that is the same still redraws them
   * when a note or the row saved last changed since, as when the change was heard (and the table
   * read) before the save returned. */
  const drawing = () => JSON.stringify([table, global, [...notes], announced]);
  let drawn = "";

  const search = h("input", { type: "search", name: "shortcutSearch", placeholder: "명령 검색" });
  search.spellcheck = false;
  search.setAttribute("aria-label", "명령 검색");
  const problem = h("p", { class: "shortcut-problem" });
  problem.setAttribute("aria-live", "polite");
  const list = h("div", { class: "shortcut-list" });
  const none = h("p", { class: "settings-note", textContent: "검색 결과가 없습니다" });
  const globalRows = h("div", { class: "shortcut-list shortcut-global-list" });
  const globalGroup = h(
    "section",
    { class: "shortcut-global" },
    h("h2", { class: "shortcut-global-title", textContent: "전역 단축키" }),
    globalRows,
  );
  const fixedRows = h("div", { class: "shortcut-fixed-list" });
  const fixedGroup = h(
    "section",
    { class: "shortcut-fixed" },
    h("h2", { class: "shortcut-fixed-title", textContent: "변경할 수 없는 단축키" }),
    fixedRows,
  );
  const resetAll = h("button", { textContent: "모두 초기화" });

  const fail = (error: unknown) => {
    problem.textContent = describeError(error);
  };
  const keysOf = (id: string) =>
    id.startsWith(GLOBAL)
      ? globalRows.querySelector<HTMLButtonElement>(
          `.shortcut-row[data-global="${id.slice(GLOBAL.length)}"] .shortcut-keys`,
        )
      : list.querySelector<HTMLButtonElement>(`.shortcut-row[data-command="${id}"] .shortcut-keys`);
  const commandOf = (id: string) => table?.commands.find((command) => command.id === id);
  const globalOf = (key: string) =>
    global?.commands.find((command) => globalKey(command.id) === key);

  /** The codes of the main keys that ended a recording and are still down. */
  const pressed = new Set<string>();
  const releasedAll = () => {
    pressed.clear();
    window.removeEventListener("keyup", onRelease, true);
    window.removeEventListener("blur", onReleaseAll);
  };
  /** Stops the keyup of a main key that ended a recording, and only that key's. A modifier's keyup
   * is let through. ⌘ released means the keys pressed under it will send no keyup (WebKit sends none
   * for a key pressed while ⌘ is down), so the list is emptied rather than wait for them. */
  const onRelease = (event: KeyboardEvent) => {
    if (event.key === "Meta") return releasedAll();
    if (!pressed.has(event.code)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pressed.delete(event.code);
    if (pressed.size === 0) releasedAll();
  };
  const onReleaseAll = () => releasedAll();

  // The keys go to the row alone while it records: the window hears them before the editor, the
  // dialogs (Escape) and anything else on the page.
  const onKey = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "keydown" || recording === null) return;
    const result = acceleratorFromEvent(event);
    if (result === null) return;
    const id = recording;
    stop();
    // The key is still down: its keyup would press the row's button (Space) and record again.
    pressed.add(event.code);
    window.addEventListener("keyup", onRelease, true);
    window.addEventListener("blur", onReleaseAll);
    if (result === "cancel") return;
    if (id.startsWith(GLOBAL)) takeGlobal(id, result === "clear" ? null : result);
    else take(id, result === "clear" ? null : result);
  };
  const onOutside = (event: Event) => {
    if (recording === null) return;
    if (!(event.target instanceof Node && keysOf(recording)?.contains(event.target))) stop();
  };
  const onLeave = () => stop();
  // A dialog opened from the menu while recording puts the focus in its own input.
  const onFocus = (event: FocusEvent) => {
    if (recording === null) return;
    if (!(event.target instanceof Node && keysOf(recording)?.contains(event.target))) stop();
  };

  const start = (id: string) => {
    if (!table || recording === id) return;
    stop();
    recording = id;
    notes.clear();
    announced = null;
    render();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("blur", onLeave);
    window.addEventListener("pagehide", onLeave);
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("focusin", onFocus, true);
    void backend.suspendShortcuts(true).catch(fail);
  };
  /** Ends a recording, every way one ends, with the menu's shortcuts given back once. Only the row's
   * button changes: a click that ended it lands on the element it was pressed on. */
  function stop() {
    if (recording === null) return;
    const id = recording;
    recording = null;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    window.removeEventListener("blur", onLeave);
    window.removeEventListener("pagehide", onLeave);
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("focusin", onFocus, true);
    // The global keys come back too, and macOS may refuse one another app took meanwhile: the
    // global rows are read again for their problem, the notes left as they are.
    void backend
      .suspendShortcuts(false)
      .then(() => reloadGlobal())
      .catch(fail);
    const keys = keysOf(id);
    const command = commandOf(id) ?? globalOf(id);
    if (keys && command) {
      keys.textContent = shown(command.current);
      keys.classList.remove("recording");
    }
  }

  /** Whether `command` has no key only because its default gave way to a key saved for another
   * command: the table says so, and that is not an entry of the saved map. Saving must not make
   * it one. An entry of the person's, empty or not, is not this. */
  const yielded = (command: ShortcutCommand): boolean => command.yielded === true;

  /** The map as saved, which is the table's shortcuts that differ from their default. */
  const savedMap = (): Shortcuts => {
    const map: Shortcuts = {};
    for (const command of table?.commands ?? [])
      if (!same(command.current, command.default) && !yielded(command))
        map[command.id] = command.current;
    return map;
  };

  /** A key recorded for `id` (`null`: none): saved, unless it is a fixed key or another
   * command's, which the row says instead. */
  const take = (id: string, accelerator: string | null) => {
    const command = commandOf(id);
    if (!table || !command || same(accelerator, command.current)) return;
    const clash = accelerator === null ? null : conflict(table, id, accelerator);
    const globalClash = global?.commands.find((g) => same(g.current, accelerator));
    if (accelerator !== null && globalClash)
      notes.set(id, { kind: "global", label: globalClash.label });
    else if (clash?.kind === "fixed") notes.set(id, { kind: "fixed", name: clash.name });
    else if (clash?.kind === "command")
      notes.set(id, { kind: "taken", id: clash.id, label: clash.label, accelerator: accelerator! });
    else return void commit(id, { [id]: accelerator });
    render();
  };

  /** Saves the table with `changes` made, as the whole map. A failure is said under row `id`, and
   * the table stays as it was: the same key can be tried again. */
  const commit = async (id: string, changes: Shortcuts) => {
    if (!table) return;
    const map: Shortcuts = {};
    for (const command of table.commands) {
      const changed = Object.hasOwn(changes, command.id);
      if (!changed && yielded(command)) continue;
      const keys = changed ? changes[command.id] : command.current;
      if (!same(keys, command.default)) map[command.id] = keys;
    }
    try {
      await backend.patchSettings({ shortcuts: map, shortcutsExpected: savedMap() });
    } catch (error) {
      if (isStale(error)) {
        void load();
        await loaded();
      }
      notes.set(id, { kind: "error", message: isStale(error) ? STALE : describeError(error) });
      render();
      return;
    }
    for (const changed of Object.keys(changes)) notes.delete(changed);
    notes.delete(id);
    announced = id;
    await load();
  };

  /** The global map as saved: the rows whose shortcut is not their default, a default that gave
   * way left out as `savedMap` leaves it. */
  const globalMap = (changes: Shortcuts = {}): Shortcuts => {
    const map: Shortcuts = {};
    for (const command of global?.commands ?? []) {
      const changed = Object.hasOwn(changes, command.id);
      if (!changed && command.yielded === true) continue;
      const keys = changed ? changes[command.id] : command.current;
      if (!same(keys, command.default)) map[command.id] = keys;
    }
    return map;
  };

  /** A key recorded for global row `key` (`null`: none): saved, unless an app command or a fixed
   * shortcut has it, which the row says instead. An editor key is saved with a warning. */
  const takeGlobal = (key: string, accelerator: string | null) => {
    const command = globalOf(key);
    if (!table || !command || same(accelerator, command.current)) return;
    const clash = accelerator === null ? null : conflict(table, key, accelerator);
    if (clash?.kind === "fixed") notes.set(key, { kind: "fixed", name: clash.name });
    else if (clash?.kind === "command") notes.set(key, { kind: "app", label: clash.label });
    else return void commitGlobal(key, { [command.id]: accelerator });
    render();
  };

  const commitGlobal = async (key: string, changes: Shortcuts) => {
    try {
      await backend.patchSettings({ globalShortcuts: globalMap(changes) });
    } catch (error) {
      notes.set(key, { kind: "error", message: describeError(error) });
      render();
      return;
    }
    notes.delete(key);
    announced = key;
    await load();
  };

  const note = (command: ShortcutCommand): HTMLElement | null => {
    const said = notes.get(command.id);
    if (said?.kind === "global")
      return h("div", {
        class: "shortcut-note error",
        role: "status",
        textContent: `전역 단축키 ‘${said.label}’에서 사용 중입니다`,
      });
    if (said?.kind === "taken") {
      const swap = h("button", { textContent: "덮어쓰기" });
      swap.addEventListener(
        "click",
        () => void commit(command.id, { [said.id]: null, [command.id]: said.accelerator }),
      );
      return h(
        "div",
        { class: "shortcut-note error", role: "status" },
        h("span", { textContent: `‘${said.label}’에서 사용 중입니다` }),
        swap,
      );
    }
    if (said?.kind === "fixed")
      return h("div", {
        class: "shortcut-note error",
        role: "status",
        textContent: `‘${said.name}’의 단축키라 변경할 수 없습니다`,
      });
    if (said?.kind === "error")
      return h("div", { class: "shortcut-note error", role: "status", textContent: said.message });
    const clash = table && command.current ? conflict(table, command.id, command.current) : null;
    if (clash?.kind !== "editor") return null;
    const warning = h("div", { class: "shortcut-note warning", textContent: masked(clash.name) });
    if (announced === command.id) warning.setAttribute("role", "status");
    return warning;
  };

  const row = (command: ShortcutCommand): HTMLElement => {
    const nameId = `shortcut-name-${command.id}`;
    const keys = h("button", {
      class: "shortcut-keys",
      id: `shortcut-keys-${command.id}`,
      textContent: recording === command.id ? "키를 누르세요" : shown(command.current),
    });
    keys.classList.toggle("recording", recording === command.id);
    keys.setAttribute("aria-labelledby", `${nameId} ${keys.id}`);
    keys.addEventListener("click", () => start(command.id));
    const changed = !same(command.current, command.default);
    let reset: HTMLButtonElement | null = null;
    if (changed) {
      reset = h("button", { class: "shortcut-reset", textContent: "초기화" });
      // The default may be another command's by now: it goes the way a recorded key does.
      reset.addEventListener("click", () => take(command.id, command.default));
    }
    return h(
      "div",
      { class: `shortcut-row${changed ? " changed" : ""}`, data: { command: command.id } },
      h(
        "span",
        { class: "shortcut-label" },
        h("span", { class: "shortcut-name", id: nameId, textContent: command.label }),
        h("span", { class: "shortcut-menu", textContent: command.menu }),
      ),
      keys,
      h("span", {
        class: "shortcut-default",
        textContent: changed ? `기본값 ${shown(command.default)}` : "기본값",
      }),
      reset,
      note(command),
    );
  };

  const globalNote = (command: GlobalShortcutCommand): HTMLElement | null => {
    const key = globalKey(command.id);
    const said = notes.get(key);
    if (said?.kind === "app")
      return h("div", {
        class: "shortcut-note error",
        role: "status",
        textContent: `‘${said.label}’에서 사용 중입니다`,
      });
    if (said?.kind === "fixed")
      return h("div", {
        class: "shortcut-note error",
        role: "status",
        textContent: `‘${said.name}’의 단축키라 변경할 수 없습니다`,
      });
    if (said?.kind === "error")
      return h("div", { class: "shortcut-note error", role: "status", textContent: said.message });
    // macOS refused the key: said for as long as it is so, not only after a save.
    if (command.problem)
      return h("div", {
        class: "shortcut-note error",
        role: "status",
        textContent: command.problem,
      });
    const clash = table && command.current ? conflict(table, key, command.current) : null;
    if (clash?.kind !== "editor") return null;
    const warning = h("div", { class: "shortcut-note warning", textContent: masked(clash.name) });
    if (announced === key) warning.setAttribute("role", "status");
    return warning;
  };

  const globalRow = (command: GlobalShortcutCommand): HTMLElement => {
    const key = globalKey(command.id);
    const nameId = `shortcut-name-global-${command.id}`;
    const keys = h("button", {
      class: "shortcut-keys",
      id: `shortcut-keys-global-${command.id}`,
      textContent: recording === key ? "키를 누르세요" : shown(command.current),
    });
    keys.classList.toggle("recording", recording === key);
    keys.setAttribute("aria-labelledby", `${nameId} ${keys.id}`);
    keys.addEventListener("click", () => start(key));
    const changed = !same(command.current, command.default);
    let reset: HTMLButtonElement | null = null;
    if (changed) {
      reset = h("button", { class: "shortcut-reset", textContent: "초기화" });
      reset.addEventListener("click", () => takeGlobal(key, command.default));
    }
    return h(
      "div",
      { class: `shortcut-row${changed ? " changed" : ""}`, data: { global: command.id } },
      h(
        "span",
        { class: "shortcut-label" },
        h("span", { class: "shortcut-name", id: nameId, textContent: command.label }),
        h("span", { class: "shortcut-menu", textContent: "다른 앱에서도 작동" }),
      ),
      keys,
      h("span", {
        class: "shortcut-default",
        textContent: changed ? `기본값 ${shown(command.default)}` : "기본값",
      }),
      reset,
      globalNote(command),
    );
  };

  function render() {
    if (!table) return;
    drawn = drawing();
    // A rebuilt row takes the focus its old one had, or its reset button that is gone now.
    const active = document.activeElement;
    const activeRow =
      active instanceof HTMLElement && (list.contains(active) || globalRows.contains(active))
        ? active.closest<HTMLElement>(".shortcut-row")
        : null;
    const focused =
      activeRow?.dataset.global !== undefined
        ? globalKey(activeRow.dataset.global)
        : activeRow?.dataset.command;
    list.replaceChildren(...table.commands.map(row));
    globalRows.replaceChildren(...(global?.commands ?? []).map(globalRow));
    fixedRows.replaceChildren(
      ...table.fixed.map((fixed) =>
        h(
          "div",
          { class: "shortcut-fixed-row" },
          h("span", { class: "shortcut-name", textContent: fixed.name }),
          h("span", {
            class: "shortcut-fixed-keys",
            textContent: formatAccelerator(fixed.accelerator),
          }),
        ),
      ),
    );
    resetAll.disabled =
      table.commands.every((command) => same(command.current, command.default)) &&
      Object.keys(globalMap()).length === 0;
    filter();
    if (focused) keysOf(focused)?.focus();
  }

  function filter() {
    if (!table) return;
    const query = search.value.trim();
    let any = false;
    table.commands.forEach((command, at) => {
      const hit = matches(query, command.label, command.current && shown(command.current));
      (list.children[at] as HTMLElement).hidden = !hit;
      any ||= hit;
    });
    let anyFixed = false;
    table.fixed.forEach((fixed, at) => {
      const hit = matches(query, fixed.name, formatAccelerator(fixed.accelerator));
      (fixedRows.children[at] as HTMLElement).hidden = !hit;
      anyFixed ||= hit;
    });
    let anyGlobal = false;
    (global?.commands ?? []).forEach((command, at) => {
      const hit = matches(query, command.label, command.current && shown(command.current));
      (globalRows.children[at] as HTMLElement).hidden = !hit;
      anyGlobal ||= hit;
    });
    none.hidden = any || anyFixed || anyGlobal;
    fixedGroup.hidden = !anyFixed;
    globalGroup.hidden = !anyGlobal;
  }
  search.addEventListener("input", filter);

  let loads = 0;
  let latest: Promise<void> = Promise.resolve();
  /** Reads the table again. One that changed — saved here or in another window — ends a
   * recording, whose row may have another shortcut now, and the notes about the old one. */
  const load = (): Promise<void> => (latest = read());
  /** Waits for the last read started, and for any started while waiting: a note put up before it
   * would be cleared by the table it brings. */
  const loaded = async () => {
    let waited;
    do await (waited = latest);
    while (waited !== latest);
  };
  const read = async () => {
    const at = ++loads;
    try {
      const [next, nextGlobal] = await Promise.all([
        backend.shortcutTable(),
        backend.globalShortcutTable(),
      ]);
      if (at !== loads) return;
      problem.textContent = "";
      if (table && JSON.stringify([next, nextGlobal]) === JSON.stringify([table, global])) {
        if (drawing() !== drawn) render();
        return;
      }
      stop();
      if (table) notes.clear();
      table = next;
      global = nextGlobal;
      render();
    } catch (error) {
      if (at === loads) fail(error);
    }
  };
  /** Reads the global rows again alone, keeping the notes a full read would clear. */
  async function reloadGlobal() {
    const next = await backend.globalShortcutTable();
    if (!table || JSON.stringify(next) === JSON.stringify(global)) return;
    global = next;
    render();
  }
  options.onConfigChanged(() => void load());

  resetAll.addEventListener("click", async () => {
    stop();
    if (!(await confirm("모든 단축키를 초기화할까요?", "초기화"))) return;
    try {
      // The global ones too, in the same save: an app default coming back may be a saved global
      // key, which a save of the app map alone would be refused for.
      const globalReset = Object.keys(globalMap()).length > 0 ? { globalShortcuts: {} } : {};
      await backend.patchSettings({ shortcuts: {}, shortcutsExpected: savedMap(), ...globalReset });
    } catch (error) {
      if (!isStale(error)) return fail(error);
      void load();
      await loaded();
      problem.textContent = STALE;
      return;
    }
    await load();
  });

  void load();
  const el = h(
    "div",
    { class: "shortcut-settings" },
    search,
    problem,
    globalGroup,
    list,
    none,
    fixedGroup,
    h("div", { class: "settings-row shortcut-footer" }, resetAll),
  );
  return {
    el,
    dispose() {
      stop();
      releasedAll();
    },
  };
}
