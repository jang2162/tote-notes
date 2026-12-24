import { describeError } from "../../app/errors";
import type {
  Backend,
  ExtensionRegistry,
  Settings,
  SettingsPatch,
  WorkspaceRoots,
} from "../../backend/types";
import { TRASH_DAYS_DEFAULT } from "../../backend/types";
import { Store } from "../store";

/** The rows of the settings screen a failure can be said under. */
export type RowId = string;

export interface SettingsState {
  /** Null until the first read. */
  loaded: { settings: Settings; registry: ExtensionRegistry; roots: WorkspaceRoots } | null;
  /** The trash's days as last saved or sent: what 「휴지통 자동 비우기」 goes back to when it is on
   * again. Kept here, not in the section: a look at another one must not make it the default, which
   * would purge memos the person meant to keep. */
  trashDays: number;
  /** Why the settings could not be read. */
  problem: string | null;
  /** Why the last change of a row did not go through, by row. */
  errors: Readonly<Record<RowId, string>>;
}

/** What the settings screen shows of the backend's settings, and the saves it makes. */
export class SettingsStore extends Store<SettingsState> {
  private reads = 0;

  constructor(private readonly backend: Backend) {
    super({ loaded: null, trashDays: TRASH_DAYS_DEFAULT, problem: null, errors: {} });
  }

  async read(): Promise<void> {
    const mine = ++this.reads;
    try {
      const [settings, registry, roots] = await Promise.all([
        this.backend.settings(),
        this.backend.extensionRegistry(),
        this.backend.workspaceRoots(),
      ]);
      if (mine !== this.reads) return;
      const trashDays = settings.trash.retentionDays ?? this.get().trashDays;
      this.set({ loaded: { settings, registry, roots }, trashDays, problem: null });
    } catch (error) {
      if (mine === this.reads) this.set({ problem: describeError(error) });
    }
  }

  fail(row: RowId, error: unknown): void {
    this.set({ errors: { ...this.get().errors, [row]: describeError(error) } });
  }

  clear(row: RowId): void {
    if (!(row in this.get().errors)) return;
    const { [row]: _, ...errors } = this.get().errors;
    this.set({ errors });
  }

  /** Runs `change` for `row`: what it throws is said under the row, until one goes through. */
  async attempt(row: RowId, change: () => Promise<unknown>): Promise<boolean> {
    try {
      await change();
      this.clear(row);
      return true;
    } catch (error) {
      this.fail(row, error);
      return false;
    }
  }

  /** Saves only the field changed here: a switch flipped a moment ago, or another window's settings
   * screen saving its own field, stays as the backend has it. */
  async save(row: RowId, patch: SettingsPatch): Promise<boolean> {
    const before = this.get().trashDays;
    const days = patch.trashRetentionDays;
    if (typeof days === "number") this.set({ trashDays: days });
    const ok = await this.attempt(row, () => this.backend.patchSettings(patch));
    if (!ok && this.get().trashDays === days) this.set({ trashDays: before });
    return ok;
  }
}
