/**
 * UNDO-MENU r1.1: the windows that register the collection Undo fallback are exactly those whose
 * capability grants `cmds-undo`. A window without it would call commands it is denied.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { WindowKind } from "../ipc/bindings";
import { windowLabel } from "../platform/windows";
import { UNDO_WINDOWS } from "./undo-fallback";

const CAPABILITIES = join(import.meta.dirname, "..", "..", "src-tauri", "capabilities");

describe("windows with a collection Undo (UNDO-MENU r1.1)", () => {
  it("are the windows whose capability grants cmds-undo", () => {
    const granted = new Set<string>();
    for (const name of readdirSync(CAPABILITIES).filter((f) => f.endsWith(".json"))) {
      const cap = JSON.parse(readFileSync(join(CAPABILITIES, name), "utf8")) as {
        windows?: string[];
        permissions?: unknown[];
      };
      if (cap.permissions?.includes("cmds-undo")) for (const w of cap.windows ?? []) granted.add(w);
    }
    expect(granted.size).toBeGreaterThan(0);
    const kinds: readonly WindowKind[] = UNDO_WINDOWS;
    expect(kinds.map(windowLabel).sort()).toEqual([...granted].sort());
  });
});
