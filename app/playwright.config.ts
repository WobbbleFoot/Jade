import { existsSync } from "node:fs";
import process from "node:process";
import { defineConfig, devices, webkit } from "@playwright/test";

// Gates pick a free port (PW_PORT) so parallel agents and integration runs never collide.
const PORT = Number(process.env.PW_PORT ?? "1430");

// FOLLOW-b r1: a local run without WebKit installed leaves the `webkit` project out and says so.
// CI (which sets CI) always keeps it, so a missing WebKit there fails the run.
const WEBKIT = Boolean(process.env.CI) || existsSync(webkit.executablePath());
if (!WEBKIT)
  console.warn(
    "Playwright: WebKit is not installed, so the `webkit` project (the custom-scheduling " +
      "security spec, the card media, study reveal and card fill specs and the navigation specs) is left out " +
      "of this run. Install it with: " +
      "pnpm -C app exec playwright install webkit",
  );

/** Opt-in tags left out of the run unless their switch is set. */
const OPT_OUT = [
  ...(process.env.PW_VISUAL === "1" ? [] : ["@visual"]),
  ...(process.env.PW_JITTER === "1" ? [] : ["@jitter"]),
];

/** UI tests run in a plain browser against the mock IPC backend (P00.08). */
export default defineConfig({
  testDir: "./e2e",
  // Compiles the app on the dev server once, before the first test (see the file).
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: true,
  // Screenshot baselines are Linux/Chromium-only: @visual runs only when PW_VISUAL=1 (gate G6).
  // NAV-JITTER: @jitter (measurements that assert nothing) runs only when PW_JITTER=1, no gate.
  ...(OPT_OUT.length > 0 ? { grepInvert: new RegExp(OPT_OUT.join("|")) } : {}),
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
  // G6-GLOBAL-BUDGET: the budget is 64 px per shot (it was 0.2 % of the shot, about 2048 px, which
  // passed a missing 743 px button and a 312 px hint-colour fix). Three full runs on 2026-12-05:
  // 486 of 492 shots differed by 0 px and the worst real noise was 2 px. @visual runs only locally
  // (PW_VISUAL=1, gate G6; CI sets GATES_SKIP_VISUAL=1), so this floor is the one that applies.
  // A section that needs more gets a named override with its own measurement, never a looser global.
  expect: {
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      threshold: 0.02,
      maxDiffPixels: 64,
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    // STUDY-BACKSTOP-FOLLOW-b: the custom-scheduling sandbox behaves differently in WebKit (the
    // engine of the Linux webview): its security spec runs there too. STUDY-REVEAL-JITTER: so does
    // the study reveal spec (the clipped reveal was seen in WebKit). STUDY-CARD-FILL: and the card
    // fill spec (an iframe clipped by a rounded container). D8 (AW-MOTION-c): and the navigation
    // specs (e2e/nav/), the screen changes users get in that engine family, and the card-change
    // frame spec; a test that needs the DevTools protocol (the CPU throttle, the animation rate)
    // skips there with its reason. CARD-MEDIA-BASE: and the card's media under the shipped CSP.
    // MATHJAX: and the formulas, a 2.3 MB script and SVG that each engine draws its own way.
    ...(WEBKIT
      ? [
          {
            name: "webkit",
            testMatch:
              /(custom-scheduling\.security|card-media\.security|card-links\.security|study[\\/](reveal|card-fill|card-frames|type-answer|mathjax)|nav[\\/][^\\/]+)\.spec\.ts/,
            use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } },
          },
        ]
      : []),
  ],
  webServer: {
    command: `pnpm exec vite --port ${String(PORT)} --strictPort`,
    env: { VITE_IPC: "mock" },
    url: `http://localhost:${String(PORT)}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
