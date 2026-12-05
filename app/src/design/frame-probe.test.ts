/// <reference types="node" />
/**
 * AW-MOTION-b b3 (DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade ladder", §2.4 Linux blur
 * fallback): the probe times a change's frames; the ladder steps the device's motion down one level
 * when 3 of the last 5 changes miss the budget (worst 34 ms, median 17 ms), and remembers it.
 */
import {
  FRAME_MEDIAN_MS,
  FRAME_WORST_MS,
  LADDER_KEY,
  Ladder,
  ladder,
  measureFrames,
  motionState,
  OPAQUE_CLASS,
  probeScreen,
  resetLadder,
  screenLine,
} from "./frame-probe";
import { readFileSync } from "node:fs";
import { computeCustomProperties, parseRules } from "./token-cascade";

/** A fake animation-frame clock: `frame(t)` runs the callbacks waiting for the next frame at `t`. */
function fakeFrames() {
  let waiting = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    waiting.set(++id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    waiting.delete(handle);
  });
  return {
    frame(t: number) {
      const now = waiting;
      waiting = new Map();
      for (const cb of now.values()) cb(t);
    },
    get waiting() {
      return waiting.size;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const OK = { worst: 20, median: 16, frames: 18 };
const SLOW_WORST = { worst: FRAME_WORST_MS + 1, median: 16, frames: 18 };
const SLOW_MEDIAN = { worst: 20, median: FRAME_MEDIAN_MS + 1, frames: 18 };

beforeEach(() => {
  localStorage.clear();
});

describe("the degrade ladder", () => {
  it("starts at full motion (level 3) on a new device", () => {
    expect(new Ladder().level).toBe(3);
  });

  it("steps down one level on the third miss of the last five, not on the second", () => {
    const ladder = new Ladder();
    ladder.record(SLOW_WORST);
    ladder.record(OK);
    ladder.record(SLOW_WORST);
    ladder.record(OK);
    expect(ladder.level).toBe(3);
    ladder.record(SLOW_WORST);
    expect(ladder.level).toBe(2);
  });

  it("counts only the last five: a miss that has left the window no longer counts", () => {
    const ladder = new Ladder();
    ladder.record(SLOW_WORST);
    ladder.record(SLOW_WORST);
    for (let i = 0; i < 4; i++) ladder.record(OK);
    // The window is now miss, ok, ok, ok, ok: one miss in it.
    ladder.record(SLOW_WORST);
    expect(ladder.level).toBe(3);
  });

  it("counts a worst-only miss and a median-only miss alike; the budget itself is no miss", () => {
    const ladder = new Ladder();
    ladder.record(SLOW_WORST);
    ladder.record(SLOW_MEDIAN);
    ladder.record({ worst: FRAME_WORST_MS, median: FRAME_MEDIAN_MS });
    expect(ladder.level).toBe(3);
    ladder.record(SLOW_MEDIAN);
    expect(ladder.level).toBe(2);
  });

  it("clears its window after a step: the next step needs three new misses", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    expect(ladder.level).toBe(2);
    ladder.record(SLOW_WORST);
    ladder.record(SLOW_WORST);
    expect(ladder.level).toBe(2);
    ladder.record(SLOW_WORST);
    expect(ladder.level).toBe(1);
  });

  it("never goes below 0 (the instant swap)", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 30; i++) ladder.record(SLOW_MEDIAN);
    expect(ladder.level).toBe(0);
  });

  it("remembers its level on the device: a new instance (a reload) reads it back", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    expect(new Ladder().level).toBe(2);
  });

  it("reads a missing, garbled or out-of-range value as full motion", () => {
    for (const raw of ["{", "null", '"x"', '{"level":7}', '{"level":-1}', '{"level":1.5}', "[]"]) {
      localStorage.setItem(LADDER_KEY, raw);
      expect(new Ladder().level, raw).toBe(3);
    }
  });

  it("reset goes back to full motion and forgets the misses, on the device too", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    ladder.record(SLOW_WORST);
    ladder.record(SLOW_WORST);
    ladder.reset();
    expect(ladder.level).toBe(3);
    expect(new Ladder().level).toBe(3);
    ladder.record(SLOW_WORST);
    expect(ladder.level).toBe(3);
  });
});

describe("the frame probe", () => {
  it("times the gaps between frames: the worst, the median and how many", () => {
    const clock = fakeFrames();
    const probe = measureFrames();
    for (const t of [1000, 1016, 1033, 1071, 1087]) clock.frame(t);
    // Gaps 16, 17, 38, 16.
    expect(probe.stop()).toEqual({ worst: 38, median: 16.5, frames: 4 });
  });

  it("takes the middle gap of an odd count", () => {
    const clock = fakeFrames();
    const probe = measureFrames();
    for (const t of [0, 10, 40, 60]) clock.frame(t);
    // Gaps 10, 30, 20.
    expect(probe.stop()).toEqual({ worst: 30, median: 20, frames: 3 });
  });

  it("stops asking for frames once stopped, and a change shorter than a frame times nothing", () => {
    const clock = fakeFrames();
    const probe = measureFrames();
    clock.frame(5);
    expect(probe.stop()).toEqual({ worst: 0, median: 0, frames: 0 });
    expect(clock.waiting).toBe(0);
  });
});

describe("the Linux blur switch (§2.4)", () => {
  const linux = () => true;

  it("on Linux, turns materials opaque once misses step the ladder down to level 1", () => {
    const ladder = new Ladder(localStorage, linux);
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    expect([ladder.level, ladder.opaque]).toEqual([2, false]);
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    expect([ladder.level, ladder.opaque]).toEqual([1, true]);
  });

  it("never off Linux, even at the instant swap", () => {
    const ladder = new Ladder(localStorage, () => false);
    for (let i = 0; i < 9; i++) ladder.record(SLOW_WORST);
    expect([ladder.level, ladder.opaque]).toEqual([0, false]);
  });

  it("is remembered with the ladder, and reset clears it", () => {
    const ladder = new Ladder(localStorage, linux);
    for (let i = 0; i < 6; i++) ladder.record(SLOW_MEDIAN);
    expect(new Ladder(localStorage, linux).opaque).toBe(true);
    ladder.reset();
    expect(ladder.opaque).toBe(false);
    expect(new Ladder(localStorage, linux).opaque).toBe(false);
  });

  it("reads a garbled flag as off", () => {
    localStorage.setItem(LADDER_KEY, '{"level":1,"opaque":"yes"}');
    expect(new Ladder(localStorage, linux).opaque).toBe(false);
  });
});

describe("the app's screen changes", () => {
  const root = document.documentElement;
  /** One screen change today → deck whose frames are `times` (ms). */
  function screenChange(times: number[], ran = true) {
    const clock = fakeFrames();
    const stop = probeScreen("today", "deck");
    for (const t of times) clock.frame(t);
    stop(ran);
  }
  const SLOW = [0, 50, 100, 150];

  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    resetLadder();
    info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  });
  afterEach(() => {
    root.classList.remove("platform-linux");
    resetLadder();
    vi.unstubAllEnvs();
  });

  it("formats the dev line", () => {
    expect(
      screenLine({ from: "today", to: "deck", worst: 21.4, median: 15.6, frames: 18, level: 3 }),
    ).toBe("[motion] screen today→deck worst 21 ms median 16 ms level 3");
  });

  it("keeps the last change for the motion lab and prints one line per change in dev builds", () => {
    screenChange([0, 16, 32, 53]);
    expect(motionState()).toEqual({
      last: { from: "today", to: "deck", worst: 21, median: 16, frames: 3, level: 3 },
      level: 3,
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      "[motion] screen today→deck worst 21 ms median 16 ms level 3",
    );
  });

  it("prints nothing in production", () => {
    vi.stubEnv("DEV", false);
    screenChange([0, 16, 32]);
    expect(info).not.toHaveBeenCalled();
  });

  it("steps the app's ladder down on misses; a change a newer one cut short doesn't count", () => {
    for (let i = 0; i < 2; i++) screenChange(SLOW);
    for (let i = 0; i < 3; i++) screenChange(SLOW, false);
    expect(ladder.level).toBe(3);
    screenChange(SLOW);
    expect(motionState().level).toBe(2);
  });

  it("on Linux at level 1 turns the root's materials opaque; reset turns them back", () => {
    root.classList.add("platform-linux");
    for (let i = 0; i < 6; i++) screenChange(SLOW);
    expect(root.classList.contains(OPAQUE_CLASS)).toBe(true);
    resetLadder();
    expect(root.classList.contains(OPAQUE_CLASS)).toBe(false);
    expect(motionState().level).toBe(3);
  });

  it("off Linux the materials stay", () => {
    for (let i = 0; i < 9; i++) screenChange(SLOW);
    expect(ladder.level).toBe(0);
    expect(root.classList.contains(OPAQUE_CLASS)).toBe(false);
  });
});

describe("opaque materials (§2.4)", () => {
  afterEach(() => {
    document.documentElement.classList.remove(OPAQUE_CLASS);
  });

  it("are back on <html> after a reload when the device remembers them", async () => {
    localStorage.setItem(LADDER_KEY, '{"level":1,"opaque":true}');
    vi.resetModules();
    await import("./frame-probe");
    expect(document.documentElement.classList.contains(OPAQUE_CLASS)).toBe(true);
  });

  it("turn every material opaque, as Reduce Transparency does", () => {
    const rules = parseRules(readFileSync("src/design/tokens.css", "utf8"));
    const props = (cls: string) =>
      computeCustomProperties(rules, { classes: ["theme-dark", "platform-linux", cls] });
    const opaque = props(OPAQUE_CLASS);
    const reduced = props("reduce-transparency");
    for (const token of [
      "--material-blur",
      "--material-bar-blur",
      "--material-bar-bg",
      "--material-popover-bg",
      "--bg-sidebar",
    ]) {
      expect(opaque.get(token), token).toBe(reduced.get(token));
    }
    expect(opaque.get("--material-blur")).toBe("none");
  });
});
