import { FEATURES, type Feature, featureEnabled } from "./features";
import table from "./features.json";

describe("build features (V1-HIDE-a, A-V1-NO-SYNC-PLUGINS)", () => {
  it("v1 ships with sync, plugins, Help and Keyboard Shortcuts off", () => {
    expect(FEATURES).toEqual({ sync: false, plugins: false, help: false, shortcuts: false });
    for (const feature of ["sync", "plugins", "help", "shortcuts"] as const) {
      expect(featureEnabled(feature)).toBe(false);
    }
  });

  it("reads the one flag file the Rust shell also reads", () => {
    for (const feature of Object.keys(table) as Feature[]) {
      expect(featureEnabled(feature)).toBe(table[feature]);
    }
  });

  // V1-HIDE-a r1 (finding 3): `satisfies` lets extra keys through, while the Rust parser
  // (`deny_unknown_fields`) turns every feature off on one. Both sides must read the same file.
  it("features.json has exactly the keys help, plugins, shortcuts and sync, all booleans", () => {
    const raw: Record<string, unknown> = table;
    expect(Object.keys(raw).sort()).toEqual(["help", "plugins", "shortcuts", "sync"]);
    for (const value of Object.values(raw)) {
      expect(typeof value).toBe("boolean");
    }
  });

  it("cannot be changed at run time", () => {
    expect(Object.isFrozen(FEATURES)).toBe(true);
    expect(() => {
      (FEATURES as { sync: boolean }).sync = true;
    }).toThrow(TypeError);
    expect(featureEnabled("sync")).toBe(false);
  });
});
