/**
 * MOTION-LADDER-RESET (plan 25): the build stamp the motion ladder's save carries. vite.config.ts
 * computes it once per build; reading the commit must never fail the build.
 */
import { buildStamp } from "./build-stamp";

describe("buildStamp", () => {
  it("is the version, a plus and the commit's short sha", () => {
    expect(buildStamp("0.1.0", () => "3357d698\n")).toBe("0.1.0+3357d698");
  });

  it("is the version alone when the sha can't be read (no git, no .git)", () => {
    const reader = () => {
      throw new Error("spawnSync git ENOENT");
    };
    expect(buildStamp("0.1.0", reader)).toBe("0.1.0");
  });

  it("is the version alone when the reader returns nothing", () => {
    expect(buildStamp("0.1.0", () => "")).toBe("0.1.0");
    expect(buildStamp("0.1.0", () => "  \n")).toBe("0.1.0");
  });

  it("is what this test run was built with (vitest inherits vite.config.ts's define)", () => {
    expect(__JADE_BUILD__).toMatch(/^\d+\.\d+\.\d+(\+[0-9a-f]+)?$/);
  });
});
