import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig({ command: "serve", mode: "test" }),
  defineConfig({
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test/setup.ts"],
      include: ["src/**/*.test.{ts,tsx}"],
      restoreMocks: true,
      // The gate machine runs many agents at once; 5 s defaults time out under load (LOG 2026-11-26).
      // Longer limits only — no assertion or perf budget changes.
      testTimeout: 15_000,
      hookTimeout: 15_000,
    },
  }),
);
