import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import prettier from "eslint-config-prettier";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";
import focusRing from "./eslint-rules/focus-ring.js";

export default defineConfig(
  {
    ignores: [
      "dist",
      "src-tauri",
      "coverage",
      "playwright-report",
      "test-results",
      "e2e/.cache",
      "src/ipc/bindings.ts",
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: {
        project: ["./tsconfig.json", "./tsconfig.node.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  reactHooks.configs.flat.recommended,
  jsxA11y.flatConfigs.strict,
  {
    rules: {
      // Logging goes through the app logger (G0: no console.log in app code).
      "no-console": ["error", { allow: ["warn", "error"] }],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },
  {
    // Startup size (SIZE-2): a barrel import makes every primitive reachable from every lazy
    // screen, and the bundler then ships them all in one shared chunk. Import the module itself:
    //   import { Button } from "../../design/primitives/Button";
    // Tests and the dev gallery (not in the production build) may keep using the barrels.
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/**/*.test.{ts,tsx}",
      "src/test/**",
      "src/features/dev-gallery/**",
      "src/**/gallery.tsx",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(\\.\\.?/)+(design/)?(primitives|charts|insights)$",
              message:
                "Import from the module file (e.g. design/primitives/Button), not the barrel: barrels pull every component into the first screen.",
            },
          ],
        },
      ],
    },
  },
  {
    // WCAG 2.4.7: never remove the outline without a focus-visible ring (see the rule).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}"],
    plugins: { athena: focusRing },
    rules: { "athena/no-bare-outline-none": "error" },
  },
  {
    // Plain-JS config files: untyped third-party plugins, so skip type-aware rules.
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { ...globals.node } },
  },
  prettier,
);
