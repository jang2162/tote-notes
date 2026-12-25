import { describeError } from "../../app/errors";
import type {
  Backend,
  GlobalShortcutCommand,
  GlobalShortcutTable,
  ShortcutCommand,
  ShortcutTable,
} from "../../backend/types";
import { conflict, sameAccelerator } from "../../shortcuts/keys";
import { isStale, masked, STALE } from "../../ui/shortcut-settings";
import { Store } from "../store";

/** What a row says under it. `swap` is there when 「바꾸기」 can take the key from the command that
 * has it. */
export interface RowNote {
  tone: "error" | "warning";
  text: string;
  swap?: () => void;
}

type Note =
  | { kind: "text"; text: string }
  | { kind: "taken"; id: string; label: string; accelerator: string };

export interface ShortcutState {
  table: ShortcutTable | null;
  global: GlobalShortcutTable | null;
  /** The row that listens for keys now, by its key (`rowKey`). */
  recording: string | null;
  notes: Readonly<Record<string, Note>>;
  /** Why the shortcuts could not be read or put back. */
  problem: string | null;
}

type Shortcuts = Record<string, string | null>;

/** Keeps a global command's row apart from an app command's of the same id. */
export const rowKey = (scope: "app" | "global", id: string) => `${scope}:${id}`;

const same = (a: string | null, b: string | null) =>
  a === b || (a !== null && b !== null && sameAccelerator(a, b));

export const isChanged = (command: { current: string | null; default: string | null }) =>
  !same(command.current, command.default);

/** The commands of `commands` whose shortcut is not their default, `changes` made: the map saved.
 * A default that gave way to a key saved elsewhere (`yielded`) is not an entry of it. */
function mapOf(
  commands: readonly Pick<ShortcutCommand, "id" | "current" | "default" | "yielded">[],
  changes: Shortcuts = {},
): Shortcuts {
  const map: Shortcuts = {};
  for (const command of commands) {
    const changed = Object.hasOwn(changes, command.id);
    if (!changed && command.yielded) continue;
    const keys = changed ? changes[command.id] : command.current;
    if (!same(keys, command.default)) map[command.id] = keys;
  }
  return map;
}

/** The 단축키 section's state, as `shortcutsSection` of src/ui/shortcut-settings.ts keeps it: what
 * a key recorded for a row does, and the whole map each save sends. */
export class ShortcutStore extends Store<ShortcutState> {
  private reads = 0;
  private latest: Promise<void> = Promise.resolve();
  private readonly unsubscribe: () => void;

  constructor(
    private readonly backend: Backend,
    onConfigChanged: (handler: () => void) => () => void,
  ) {
    super({ table: null, global: null, recording: null, notes: {}, problem: null });
    this.unsubscribe = onConfigChanged(() => void this.load());
    window.addEventListener("pagehide", this.stop);
    void this.load();
  }

  dispose(): void {
    this.stop();
    this.unsubscribe();
    window.removeEventListener("pagehide", this.stop);
  }

  /** Row `key` has begun to listen for keys: the menu and the global shortcuts are quiet. */
  start(key: string): void {
    if (!this.get().table || this.get().recording === key) return;
    this.stop();
    this.set({ recording: key, notes: {} });
    void this.backend.suspendShortcuts(true).catch(this.fail);
  }

  /** Ends a recording, every way one ends, with the shortcuts given back once. */
  readonly stop = (): void => {
    if (this.get().recording === null) return;
    this.set({ recording: null });
    // The global keys come back too, and macOS may refuse one another app took meanwhile: the
    // global rows are read again for their problem, the notes left as they are.
    void this.backend
      .suspendShortcuts(false)
      .then(async () => this.set({ global: await this.backend.globalShortcutTable() }))
      .catch(this.fail);
  };

  /** A key recorded for app command `id` (`null`: none): saved, unless something else has it,
   * which the row says instead. */
  take(id: string, accelerator: string | null): void {
    const { table, global } = this.get();
    const command = table?.commands.find((each) => each.id === id);
    if (!table || !command || same(accelerator, command.current)) return;
    const key = rowKey("app", id);
    if (accelerator !== null) {
      const taken = global?.commands.find((each) => same(each.current, accelerator));
      if (taken) return this.say(key, `전역 단축키 ‘${taken.label}’에서 사용 중입니다`);
      const clash = conflict(table, id, accelerator);
      if (clash?.kind === "fixed")
        return this.say(key, `‘${clash.name}’의 단축키라 변경할 수 없습니다`);
      if (clash?.kind === "command")
        return this.note(key, { kind: "taken", id: clash.id, label: clash.label, accelerator });
    }
    void this.commit(key, { [id]: accelerator });
  }

  takeGlobal(id: string, accelerator: string | null): void {
    const { table, global } = this.get();
    const command = global?.commands.find((each) => each.id === id);
    if (!table || !global || !command || same(accelerator, command.current)) return;
    const key = rowKey("global", id);
    const clash = accelerator === null ? null : conflict(table, key, accelerator);
    if (clash?.kind === "fixed")
      return this.say(key, `‘${clash.name}’의 단축키라 변경할 수 없습니다`);
    if (clash?.kind === "command") return this.say(key, `‘${clash.label}’에서 사용 중입니다`);
    const globalShortcuts = mapOf(global.commands, { [id]: accelerator });
    void this.send(key, () => this.backend.patchSettings({ globalShortcuts }));
  }

  /** Whether any shortcut is not its default. */
  get changed(): boolean {
    const { table, global } = this.get();
    return (
      !!table?.commands.some(isChanged) || Object.keys(mapOf(global?.commands ?? [])).length > 0
    );
  }

  async resetAll(): Promise<void> {
    const { table, global } = this.get();
    if (!table) return;
    this.stop();
    try {
      // The global ones too, in the same save: an app default coming back may be a saved global
      // key, which a save of the app map alone would be refused for.
      const reset = Object.keys(mapOf(global?.commands ?? [])).length > 0;
      await this.backend.patchSettings({
        shortcuts: {},
        shortcutsExpected: mapOf(table.commands),
        ...(reset ? { globalShortcuts: {} } : {}),
      });
    } catch (error) {
      if (!isStale(error)) return this.fail(error);
      await this.reload();
      return this.set({ problem: STALE });
    }
    await this.load();
  }

  /** What app command `command`'s row says under it. */
  noteOf(command: ShortcutCommand): RowNote | null {
    return this.rowNote(rowKey("app", command.id), command.id, command.current);
  }

  globalNoteOf(command: GlobalShortcutCommand): RowNote | null {
    const key = rowKey("global", command.id);
    // macOS refused the key: said for as long as it is so, not only after a save.
    if (command.problem && !this.get().notes[key]) return { tone: "error", text: command.problem };
    return this.rowNote(key, key, command.current);
  }

  private rowNote(key: string, id: string, current: string | null): RowNote | null {
    const { notes, table } = this.get();
    const said = notes[key];
    if (said?.kind === "text") return { tone: "error", text: said.text };
    if (said?.kind === "taken")
      return {
        tone: "error",
        text: `‘${said.label}’에서 사용 중입니다`,
        swap: () => void this.commit(key, { [said.id]: null, [id]: said.accelerator }),
      };
    const clash = table && current ? conflict(table, id, current) : null;
    return clash?.kind === "editor" ? { tone: "warning", text: masked(clash.name) } : null;
  }

  private note(key: string, note: Note): void {
    this.set({ notes: { ...this.get().notes, [key]: note } });
  }

  private say(key: string, text: string): void {
    this.note(key, { kind: "text", text });
  }

  private readonly fail = (error: unknown): void => this.set({ problem: describeError(error) });

  /** Saves the app table with `changes` made, as the whole map. */
  private commit(key: string, changes: Shortcuts): Promise<void> {
    const { commands } = this.get().table!;
    return this.send(key, () =>
      this.backend.patchSettings({
        shortcuts: mapOf(commands, changes),
        shortcutsExpected: mapOf(commands),
      }),
    );
  }

  /** A failure is said under row `key`, and the table stays as it was: the same key can be tried
   * again. */
  private async send(key: string, save: () => Promise<void>): Promise<void> {
    try {
      await save();
    } catch (error) {
      if (isStale(error)) await this.reload();
      return this.say(key, isStale(error) ? STALE : describeError(error));
    }
    this.set({ notes: {} });
    await this.load();
  }

  private load(): Promise<void> {
    return (this.latest = this.read());
  }

  /** Reads the table, then waits for any read started meanwhile: a note put up before it would be
   * cleared by the table it brings. */
  private async reload(): Promise<void> {
    void this.load();
    let waited;
    do await (waited = this.latest);
    while (waited !== this.latest);
  }

  /** Reads the table again. One that changed — saved here or in another window — ends a recording,
   * whose row may have another shortcut now, and the notes about the old one. */
  private async read(): Promise<void> {
    const mine = ++this.reads;
    try {
      const [table, global] = await Promise.all([
        this.backend.shortcutTable(),
        this.backend.globalShortcutTable(),
      ]);
      if (mine !== this.reads) return;
      const before = this.get();
      const isSame =
        JSON.stringify([table, global]) === JSON.stringify([before.table, before.global]);
      if (isSame) return this.set({ problem: null });
      this.stop();
      this.set({ table, global, notes: {}, problem: null });
    } catch (error) {
      if (mine === this.reads) this.fail(error);
    }
  }
}
