import { useSyncExternalStore } from "react";

import { Store } from "../ui/store";

export { Store };

export function useStore<T extends object>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}
