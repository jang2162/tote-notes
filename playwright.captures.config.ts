import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.TOTE_E2E_PORT ?? 1430);

/** The screens for Capturebound (docs/guides/captures.md): the size a new window has
 * (`DEFAULT_WIDTH` in src-tauri/src/app/windows.rs) on a Retina screen. No retries: a picture that
 * comes out only at times is one that will differ at times. */
export default defineConfig({
  testDir: "tests/captures",
  outputDir: "temp/captures-results",
  retries: 0,
  reporter: "list",
  use: {
    ...devices["Desktop Safari"],
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1100, height: 760 },
    deviceScaleFactor: 2,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: {
    command: `pnpm exec vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
  },
});
