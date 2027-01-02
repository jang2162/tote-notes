import { useConfirm } from "@develma/ui";

import { errorCode, type Backend, type ExtensionSummary } from "../../backend/types";

/** Installs the package or folder `pick` answers, and asks before it takes the place of the same
 * extension installed already. Null when nothing was picked, or the question was answered no. */
export function useInstall(
  backend: Backend,
): (pick: () => Promise<string | null>) => Promise<ExtensionSummary | null> {
  const confirm = useConfirm();
  return async (pick) => {
    const path = await pick();
    if (!path) return null;
    try {
      return await backend.installExtension(path, false);
    } catch (error) {
      if (errorCode(error) !== "already-installed") throw error;
      const [id, version] = (error instanceof Error ? error.message : String(error)).split(" ");
      const sure = await confirm({
        title: `설치된 ${id} ${version} 확장을 교체할까요?`,
        confirmLabel: "교체",
      });
      return sure ? backend.installExtension(path, true) : null;
    }
  };
}
