import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

// Gates pick a free port (PW_PORT) so parallel agents and integration runs never collide.
const PORT = Number(process.env.PW_PORT ?? "1430");

/** UI tests run in a plain browser against the mock IPC backend (P00.08). */
export default defineConfig({
  testDir: "./e2e",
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
  expect: {
    toHaveScreenshot: { animations: "disabled", caret: "hide", maxDiffPixelRatio: 0.002 },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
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
