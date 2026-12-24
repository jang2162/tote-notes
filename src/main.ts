import { undoDepth } from "@codemirror/commands";

import { AppController } from "./app/controller";
import type { Backend } from "./backend/types";
import { reactParts } from "./ui/react-parts";

async function chooseBackend(): Promise<{ backend: Backend; fake: boolean }> {
  if ("__TAURI_INTERNALS__" in window) {
    const { TauriBackend } = await import("./backend/tauri");
    return { backend: new TauriBackend(), fake: false };
  }
  // Outside the app — a browser on the Vite dev server, the UI tests — an in-memory stand-in. A page
  // opened as `?window=ws-<n>` is one of several windows sharing it (`FakeHub`).
  const { FakeBackend } = await import("./backend/fake");
  const label = new URLSearchParams(location.search).get("window");
  return {
    backend: label ? FakeBackend.fromHub(label) : FakeBackend.fromSessionStorage(),
    fake: true,
  };
}

void (async () => {
  const { backend, fake } = await chooseBackend();
  const parts = reactParts();
  // Read only when a part is on: React and `@develma/ui` are no part of the page otherwise.
  const screens = parts.size > 0 ? (await import("./ui-react")).reactScreens(parts) : undefined;
  const app = new AppController(document.body, backend, screens);
  // `undoDepth` is the app's own copy of the module: a copy the page imported apart would look
  // for another history field and find none.
  const handle = { app, backend, ready: false, undoDepth };
  // The UI tests drive the fake backend and inspect the editor through this handle.
  if (fake) Object.assign(window, { __tote: handle });
  try {
    await app.start();
    handle.ready = true;
  } catch (error) {
    document.body.textContent = `Tote Notes 를 시작하지 못했습니다: ${String(error)}`;
  }
})();
