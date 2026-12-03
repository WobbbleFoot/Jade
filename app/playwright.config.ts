import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

// Gates pick a free port (PW_PORT) so parallel agents and integration runs never collide.
const PORT = Number(process.env.PW_PORT ?? "1430");

/** UI tests run in a plain browser against the mock IPC backend (P00.08). */
export default defineConfig({
  testDir: "./e2e",
  // Compiles the app on the dev server once, before the first test (see the file).
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: true,
  // Screenshot baselines are Linux/Chromium-only: @visual runs only when PW_VISUAL=1 (gate G6).
  ...(process.env.PW_VISUAL === "1" ? {} : { grepInvert: /@visual/ }),
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${String(PORT)}`,
    trace: "retain-on-failure",
  },
  // P10.07 visual tests: one Linux baseline per image (no platform suffix), stable rendering.
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFileName}/{arg}{ext}",
  // DS-2: `threshold` is the per-pixel colour distance (YIQ, 0–1) under which two pixels count as
  // equal. Playwright's default of 0.2 hid low-contrast light-theme UI: removing a whole row of
  // segmented controls counted 358 px, under the 2048 px budget. At 0.02, every non-overlay
  // baseline still matched with 0 px, open overlays (backdrop blur) differed by up to 1455 px,
  // and the same removal counted 82960 px.
  expect: {
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      threshold: 0.02,
      maxDiffPixelRatio: 0.002,
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    // STUDY-BACKSTOP-FOLLOW-b: the custom-scheduling sandbox behaves differently in WebKit (the
    // engine of the Linux webview): its security spec runs there too, and only that spec.
    {
      name: "webkit",
      testMatch: /custom-scheduling\.security\.spec\.ts/,
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    command: `pnpm exec vite --port ${String(PORT)} --strictPort`,
    env: { VITE_IPC: "mock" },
    url: `http://localhost:${String(PORT)}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
