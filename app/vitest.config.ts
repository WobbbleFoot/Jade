import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig({ command: "serve", mode: "test" }),
  defineConfig({
    // SIZE-2 trial: the testing library's CommonJS build would `require("react-dom")` past the
    // aliases; its ES module build goes through them.
    // Inlined libraries must resolve to their ES module builds (the CommonJS ones `require` React):
    // prefer a package's "module" entry over its "node" one. Only that condition: Vitest also hands
    // these to Node itself, and "import" there made jsdom `require` the ES build of decimal.js.
    ssr: { resolve: { conditions: ["module"] } },
    resolve: {
      conditions: ["module"],
      alias: [
        {
          find: /^@testing-library\/react$/,
          replacement: fileURLToPath(
            new URL(
              "./node_modules/@testing-library/react/dist/@testing-library/react.esm.js",
              import.meta.url,
            ),
          ),
        },
      ],
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test/setup.ts"],
      include: ["src/**/*.test.{ts,tsx}"],
      restoreMocks: true,
      // SIZE-2 trial: the React aliases (vite.config.ts) must also apply inside the libraries
      // that import React, or tests would run two renderers side by side.
      server: {
        deps: {
          inline: [
            /@base-ui\//,
            /@floating-ui\/react-dom/,
            /@tanstack\/react-query/,
            /@testing-library\/react/,
            /lucide-react/,
          ],
        },
      },
      // The gate machine runs many agents at once; 5 s defaults time out under load (LOG 2026-11-26).
      // Longer limits only — no assertion or perf budget changes.
      testTimeout: 15_000,
      hookTimeout: 15_000,
    },
  }),
);
