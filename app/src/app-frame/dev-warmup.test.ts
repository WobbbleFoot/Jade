// @vitest-environment node
import { existsSync } from "node:fs";
import type { UserConfig } from "vite";
import { describe, expect, it } from "vitest";
import viteConfig from "../../vite.config";

/**
 * DEV-WARMUP (docs/research/BLANK-WINDOW.md): `just dev` warms the startup modules while the Rust
 * binary is still building its window, so the first page load doesn't wait for ~200 on-demand
 * transforms. These tests pin which files are warmed and that tests don't warm anything.
 */

function warmupFor(mode: string): string[] | undefined {
  const config: UserConfig = viteConfig({ command: "serve", mode });
  return config.server?.warmup?.clientFiles;
}

describe("dev server warmup", () => {
  it("warms the entry and the default screen in development", () => {
    expect(warmupFor("development")).toEqual(
      expect.arrayContaining(["./src/main.tsx", "./src/features/home/TodayScreen.tsx"]),
    );
  });

  it("lists only files that exist", () => {
    const files = warmupFor("development") ?? [];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files)
      expect(existsSync(new URL(file, new URL("../../", import.meta.url)))).toBe(true);
  });

  it("warms nothing under vitest", () => {
    expect(warmupFor("test") ?? []).toEqual([]);
  });
});
