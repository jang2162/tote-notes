import { describeError } from "../../app/errors";
import type {
  Backend,
  ExtensionRegistry,
  Settings,
  SettingsPatch,
  WorkspaceRoots,
} from "../../backend/types";
import { Store } from "../store";

/** The rows of the settings screen a failure can be said under. */
export type RowId = string;

export interface SettingsState {
  /** Null until the first read. */
  loaded: { settings: Settings; registry: ExtensionRegistry; roots: WorkspaceRoots } | null;
  /** Why the settings could not be read. */
  problem: string | null;
  /** Why the last change of a row did not go through, by row. */
  errors: Readonly<Record<RowId, string>>;
}

/** What the settings screen shows of the backend's settings, and the saves it makes. */
export class SettingsStore extends Store<SettingsState> {
  private reads = 0;

  constructor(private readonly backend: Backend) {
    super({ loaded: null, problem: null, errors: {} });
  }

  async read(): Promise<void> {
    const mine = ++this.reads;
    try {
      const [settings, registry, roots] = await Promise.all([
        this.backend.settings(),
        this.backend.extensionRegistry(),
        this.backend.workspaceRoots(),
      ]);
      if (mine === this.reads) this.set({ loaded: { settings, registry, roots }, problem: null });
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
  save(row: RowId, patch: SettingsPatch): Promise<boolean> {
    return this.attempt(row, () => this.backend.patchSettings(patch));
  }
}
