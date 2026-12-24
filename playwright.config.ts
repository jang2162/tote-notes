import { defineConfig, devices } from "@playwright/test";

// Worktrees run side by side, so the port comes from the environment
// (docs/guideline/base/08-shared-resources.md); strictPort makes a clash fail loudly.
const port = Number(process.env.TOTE_E2E_PORT ?? 1430);
// The parts drawn with React (`src/ui/react-parts.ts`), none by default:
// `TOTE_REACT_PARTS=settings,tabs pnpm test:e2e`.
const parts = process.env.TOTE_REACT_PARTS;
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  // WebKit is the engine closest to the app's WKWebView.
  projects: [{ name: "webkit", use: { ...devices["Desktop Safari"] } }],
  use: {
    baseURL,
    storageState: parts
      ? {
          cookies: [],
          origins: [
            { origin: baseURL, localStorage: [{ name: "tote.react-parts", value: parts }] },
          ],
        }
      : undefined,
  },
  webServer: {
    command: `pnpm exec vite --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
