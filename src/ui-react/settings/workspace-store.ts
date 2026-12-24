import { describeError } from "../../app/errors";
import type { Backend, WorkspaceListItem } from "../../backend/types";
import { arranged } from "../../ui/workspace-settings";
import { Store } from "../store";

export interface WorkspaceState {
  /** Null until the first read. */
  items: WorkspaceListItem[] | null;
  problem: string | null;
}

/** The 워크스페이스 section's state: the workspaces in their set order, each change saved as it is
 * made. */
export class WorkspaceStore extends Store<WorkspaceState> {
  /** Bumped by every read and every change made here: a read answered after a later one, or after a
   * change, is out of date. */
  private version = 0;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly backend: Backend,
    onWorkspacesChanged: (handler: () => void) => () => void,
  ) {
    super({ items: null, problem: null });
    this.unsubscribe = onWorkspacesChanged(() => void this.load());
    void this.load();
  }

  dispose(): void {
    this.version++;
    this.unsubscribe();
  }

  /** The workspaces in the order `items` puts them. One the order file cannot name stays last. */
  reorder(items: readonly WorkspaceListItem[]): Promise<void> {
    return this.save([
      ...items.filter((item) => item.orderable),
      ...items.filter((item) => !item.orderable),
    ]);
  }

  hide(path: string, hidden: boolean): Promise<void> {
    const items = this.get().items ?? [];
    return this.save(items.map((item) => (item.path === path ? { ...item, hidden } : item)));
  }

  /** Runs `change` and reads the list again, whichever way it went. */
  async change(change: () => Promise<unknown>): Promise<void> {
    try {
      await change();
      this.set({ problem: null });
    } catch (error) {
      await this.load();
      return this.set({ problem: describeError(error) });
    }
    await this.load();
  }

  /** Saves the rows as they are drawn now. A save that fails says why and shows what is saved. */
  private async save(items: WorkspaceListItem[]): Promise<void> {
    ++this.version;
    this.set({ items });
    try {
      await this.backend.setWorkspaceOrder(
        items.map((item) => item.path),
        items.filter((item) => item.hidden).map((item) => item.path),
      );
      this.set({ problem: null });
    } catch (error) {
      await this.load();
      this.set({ problem: describeError(error) });
    }
  }

  private async load(): Promise<void> {
    const mine = ++this.version;
    try {
      const items = arranged(await this.backend.listWorkspaces());
      if (mine === this.version) this.set({ items });
    } catch (error) {
      if (mine === this.version) this.set({ problem: describeError(error) });
    }
  }
}
