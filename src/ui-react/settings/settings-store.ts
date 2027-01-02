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

/** A failure whose message is the whole of what the row says of it. */
export class RowError extends Error {}

export interface SettingsState {
  /** Null until the first read. */
  loaded: {
    settings: Settings;
    registry: ExtensionRegistry;
    roots: WorkspaceRoots;
    /** The version running; empty when it could not be had. */
    version: string;
  } | null;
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
  /** Changes sent and not answered yet. */
  private changing = 0;

  constructor(private readonly backend: Backend) {
    super({ loaded: null, trashDays: TRASH_DAYS_DEFAULT, problem: null, errors: {} });
  }

  /** While a change is on its way nothing is read: `change` reads once the last is answered. */
  async read(): Promise<void> {
    if (this.changing > 0) return;
    const mine = ++this.reads;
    try {
      const [settings, registry, roots, version] = await Promise.all([
        this.backend.settings(),
        this.backend.extensionRegistry(),
        this.backend.workspaceRoots(),
        this.backend.appVersion().catch(() => ""),
      ]);
      if (mine !== this.reads) return;
      const trashDays = settings.trash.retentionDays ?? this.get().trashDays;
      this.set({ loaded: { settings, registry, roots, version }, trashDays, problem: null });
    } catch (error) {
      if (mine === this.reads) this.set({ problem: describeError(error) });
    }
  }

  fail(row: RowId, error: unknown): void {
    const text = error instanceof RowError ? error.message : describeError(error);
    this.set({ errors: { ...this.get().errors, [row]: text } });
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

  /** `attempt` for a change of what `read` reads. A read under way is dropped: it may be from before
   * the change, and a field given that older value back takes the same value typed again for one
   * saved already, and does not send it. */
  async change(row: RowId, change: () => Promise<unknown>): Promise<boolean> {
    this.changing++;
    this.reads++;
    const ok = await this.attempt(row, change);
    // A task later: the field learns first that its save failed, or the read would take the value
    // still in it for the saved one and put the old one in its place.
    if (--this.changing === 0) setTimeout(() => void this.read());
    return ok;
  }

  /** Saves only the field changed here: a switch flipped a moment ago, or another window's settings
   * screen saving its own field, stays as the backend has it. */
  async save(row: RowId, patch: SettingsPatch): Promise<boolean> {
    const before = this.get().trashDays;
    const days = patch.trashRetentionDays;
    if (typeof days === "number") this.set({ trashDays: days });
    const ok = await this.change(row, () => this.backend.patchSettings(patch));
    if (!ok && this.get().trashDays === days) this.set({ trashDays: before });
    return ok;
  }
}
