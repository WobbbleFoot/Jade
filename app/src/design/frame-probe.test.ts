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
  LADDER_MAX_AGE_MS,
  Ladder,
  ladder,
  measureFrames,
  motionState,
  OPAQUE_CLASS,
  cardLine,
  probeCard,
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
/** A save as this build writes it (MOTION-LADDER-RESET): `fields`, this build's stamp and now. */
const saved = (fields: object) =>
  JSON.stringify({ ...fields, build: __JADE_BUILD__, savedAt: Date.now() });
/** What every save carries besides the levels: this build's stamp and when it was written. */
const STAMP = { build: __JADE_BUILD__, savedAt: expect.any(Number) as unknown };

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
    const bad = [saved({ level: 7 }), saved({ level: -1 }), saved({ level: 1.5 })];
    for (const raw of [
      "{",
      "null",
      '"x"',
      '{"level":7}',
      '{"level":-1}',
      '{"level":1.5}',
      "[]",
      ...bad,
    ]) {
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

describe("a stale save is measured again (MOTION-LADDER-RESET)", () => {
  const BUILD = "0.1.0+abc1234";
  const NOW = 1_800_000_000_000;
  /** A ladder on Linux built as `BUILD`, with the clock at `NOW`. */
  const at = (now = NOW) =>
    new Ladder(
      localStorage,
      () => true,
      BUILD,
      () => now,
    );
  /** Stores a dropped ladder (level 1, blur off, card 0) with `stamp`'s fields. */
  const put = (stamp: Record<string, unknown>) => {
    localStorage.setItem(LADDER_KEY, JSON.stringify({ level: 1, opaque: true, card: 0, ...stamp }));
  };
  const values = (ladder: Ladder) => [ladder.level, ladder.opaque, ladder.card];
  /** Read as a new device, with the key gone. */
  const expectFresh = (ladder: Ladder, why: string) => {
    expect(values(ladder), why).toEqual([3, false, 1]);
    expect(localStorage.getItem(LADDER_KEY), why).toBeNull();
  };

  it("keeps a save from this build within 14 days: level, blur off and card as stored", () => {
    put({ build: BUILD, savedAt: NOW - 1000 });
    expect(values(at())).toEqual([1, true, 0]);
    put({ build: BUILD, savedAt: NOW - LADDER_MAX_AGE_MS });
    expect(values(at())).toEqual([1, true, 0]);
    expect(localStorage.getItem(LADDER_KEY)).not.toBeNull();
  });

  it("measures again after an update: a save from another build reads as new and is removed", () => {
    put({ build: "0.1.0+0000000", savedAt: NOW - 1000 });
    expectFresh(at(), "other build");
  });

  it("measures again once after this ships: a save with no build reads as new and is removed", () => {
    put({ savedAt: NOW - 1000 });
    expectFresh(at(), "no build");
    localStorage.setItem(LADDER_KEY, '{"level":1,"opaque":true,"card":0}');
    expectFresh(at(), "the shape before");
  });

  it("measures again after 14 days: an older save reads as new and is removed", () => {
    put({ build: BUILD, savedAt: NOW - LADDER_MAX_AGE_MS - 1 });
    expectFresh(at(), "14 days and 1 ms");
  });

  it("measures again when the save is from the future (a clock that jumped back)", () => {
    put({ build: BUILD, savedAt: NOW + 1 });
    expectFresh(at(), "1 ms ahead");
  });

  it("measures again when the save's time is missing or not a number", () => {
    for (const savedAt of [undefined, null, "1799999999000", true, {}]) {
      put({ build: BUILD, savedAt });
      expectFresh(at(), savedAt === undefined ? "missing" : JSON.stringify(savedAt));
    }
  });

  it("writes this build's stamp and the time with every save", () => {
    const ladder = at();
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    for (let i = 0; i < 5; i++) ladder.record(OK);
    expect(JSON.parse(localStorage.getItem(LADDER_KEY) ?? "null")).toEqual({
      level: 3,
      opaque: true,
      card: 1,
      build: BUILD,
      savedAt: NOW,
    });
    expect(values(at(NOW + 1000))).toEqual([3, true, 1]);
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

describe("the Linux blur trial (§2.4)", () => {
  const linux = () => true;
  const stored = () => JSON.parse(localStorage.getItem(LADDER_KEY) ?? "null") as unknown;
  /** Three misses: a step down is due. */
  const due = (ladder: Ladder) => {
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
  };

  it("on Linux with blur on, a due step down starts a trial instead: level holds, opaque, nothing stored", () => {
    const ladder = new Ladder(localStorage, linux);
    due(ladder);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([3, true, "trial"]);
    expect(localStorage.getItem(LADDER_KEY)).toBeNull();
    expect(new Ladder(localStorage, linux).opaque).toBe(false);
  });

  it("passes when its five changes miss fewer than three times: blur stays off at the same level, stored", () => {
    const ladder = new Ladder(localStorage, linux);
    due(ladder);
    for (const sample of [SLOW_WORST, OK, SLOW_MEDIAN, OK]) ladder.record(sample);
    expect(ladder.blur).toBe("trial");
    expect(localStorage.getItem(LADDER_KEY)).toBeNull();
    ladder.record(OK);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([3, true, "off"]);
    expect(stored()).toEqual({ level: 3, opaque: true, card: 1, ...STAMP });
    expect(new Ladder(localStorage, linux).opaque).toBe(true);
  });

  it("fails on its third miss without waiting for five: blur back on, one level down, stored", () => {
    const ladder = new Ladder(localStorage, linux);
    due(ladder);
    for (const sample of [OK, SLOW_WORST, SLOW_MEDIAN]) ladder.record(sample);
    expect(ladder.blur).toBe("trial");
    ladder.record(SLOW_WORST);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([2, false, "on"]);
    expect(stored()).toEqual({ level: 2, opaque: false, card: 1, ...STAMP });
  });

  it("runs once a session: after a failed trial, steps down plainly to 1 and 0, never opaque", () => {
    const ladder = new Ladder(localStorage, linux);
    due(ladder);
    due(ladder);
    expect([ladder.level, ladder.blur]).toEqual([2, "on"]);
    due(ladder);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([1, false, "on"]);
    due(ladder);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([0, false, "on"]);
    expect(stored()).toEqual({ level: 0, opaque: false, card: 1, ...STAMP });
  });

  it("after a passed trial, a later step down is plain and blur stays off", () => {
    const ladder = new Ladder(localStorage, linux);
    due(ladder);
    for (let i = 0; i < 5; i++) ladder.record(OK);
    due(ladder);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([2, true, "off"]);
    expect(stored()).toEqual({ level: 2, opaque: true, card: 1, ...STAMP });
  });

  it("never runs once blur is stored off: a due step down is plain", () => {
    localStorage.setItem(LADDER_KEY, saved({ level: 3, opaque: true, card: 1 }));
    const ladder = new Ladder(localStorage, linux);
    expect(ladder.blur).toBe("off");
    due(ladder);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([2, true, "off"]);
    expect(stored()).toEqual({ level: 2, opaque: true, card: 1, ...STAMP });
  });

  it("a card drop during a trial stores blur on: the trial's opaque is this session's only", () => {
    const ladder = new Ladder(localStorage, linux);
    due(ladder);
    for (let i = 0; i < 3; i++) ladder.recordCard(SLOW_WORST);
    expect([ladder.card, ladder.opaque, ladder.blur]).toEqual([0, true, "trial"]);
    expect(stored()).toEqual({ level: 3, opaque: false, card: 0, ...STAMP });
    expect(new Ladder(localStorage, linux).opaque).toBe(false);
  });

  it("never off Linux, even at the instant swap", () => {
    const ladder = new Ladder(localStorage, () => false);
    due(ladder);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([2, false, "on"]);
    for (let i = 0; i < 6; i++) ladder.record(SLOW_WORST);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([0, false, "on"]);
  });

  it("is remembered with the ladder once a trial passed, and reset clears it", () => {
    const ladder = new Ladder(localStorage, linux);
    for (let i = 0; i < 3; i++) ladder.record(SLOW_MEDIAN);
    for (let i = 0; i < 5; i++) ladder.record(OK);
    expect(new Ladder(localStorage, linux).opaque).toBe(true);
    ladder.reset();
    expect(ladder.opaque).toBe(false);
    expect(new Ladder(localStorage, linux).opaque).toBe(false);
  });

  it("reset ends a running trial: blur on, level 3, and a new trial can run", () => {
    const ladder = new Ladder(localStorage, linux);
    due(ladder);
    ladder.reset();
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([3, false, "on"]);
    // The trial's misses are gone too: five fine changes neither pass nor fail anything.
    for (let i = 0; i < 5; i++) ladder.record(OK);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([3, false, "on"]);
    due(ladder);
    expect([ladder.level, ladder.opaque, ladder.blur]).toEqual([3, true, "trial"]);
  });

  it("reads a garbled flag as off", () => {
    localStorage.setItem(LADDER_KEY, saved({ level: 1, opaque: "yes" }));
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
      screenLine({
        from: "today",
        to: "deck",
        worst: 21.4,
        median: 15.6,
        frames: 18,
        level: 3,
        blur: "on",
      }),
    ).toBe("[motion] screen today→deck worst 22 ms median 16 ms level 3 blur on");
  });

  it("rounds the dev line up, so a printed budget is never a hidden miss", () => {
    expect(
      screenLine({
        from: "today",
        to: "deck",
        worst: 34.4,
        median: 17.01,
        frames: 3,
        level: 3,
        blur: "on",
      }),
    ).toBe("[motion] screen today→deck worst 35 ms median 18 ms level 3 blur on");
  });

  it("ends the dev line with the blur state: on, off or trial", () => {
    const base = { from: "a", to: "b", worst: 20, median: 16, frames: 3, level: 2 };
    for (const blur of ["on", "off", "trial"] as const) {
      expect(screenLine({ ...base, blur })).toBe(
        `[motion] screen a→b worst 20 ms median 16 ms level 2 blur ${blur}`,
      );
    }
  });

  it("keeps the last change for the motion lab and prints one line per change in dev builds", () => {
    screenChange([0, 16, 32, 53]);
    expect(motionState()).toEqual({
      last: { from: "today", to: "deck", worst: 21, median: 16, frames: 3, level: 3, blur: "on" },
      level: 3,
      blur: "on",
      lastCard: null,
      cardLevel: 1,
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      "[motion] screen today→deck worst 21 ms median 16 ms level 3 blur on",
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

  it("on Linux a due step down puts opaque on the root as a trial, stores nothing; reset takes it off", () => {
    root.classList.add("platform-linux");
    for (let i = 0; i < 3; i++) screenChange(SLOW);
    expect(root.classList.contains(OPAQUE_CLASS)).toBe(true);
    expect([motionState().level, motionState().blur, motionState().last?.blur]).toEqual([
      3,
      "trial",
      "trial",
    ]);
    expect(info).toHaveBeenLastCalledWith(
      "[motion] screen today→deck worst 50 ms median 50 ms level 3 blur trial",
    );
    expect(localStorage.getItem(LADDER_KEY)).toBeNull();
    resetLadder();
    expect(root.classList.contains(OPAQUE_CLASS)).toBe(false);
    expect([motionState().level, motionState().blur]).toEqual([3, "on"]);
  });

  it("on Linux a passed trial keeps the root opaque; a failed one takes it off a level lower", () => {
    root.classList.add("platform-linux");
    for (let i = 0; i < 3; i++) screenChange(SLOW);
    for (let i = 0; i < 5; i++) screenChange([0, 16, 32]);
    expect(root.classList.contains(OPAQUE_CLASS)).toBe(true);
    expect([motionState().level, motionState().blur]).toEqual([3, "off"]);
    resetLadder();
    for (let i = 0; i < 6; i++) screenChange(SLOW);
    expect(root.classList.contains(OPAQUE_CLASS)).toBe(false);
    expect([motionState().level, motionState().blur]).toEqual([2, "on"]);
    expect(info).toHaveBeenLastCalledWith(
      "[motion] screen today→deck worst 50 ms median 50 ms level 2 blur on",
    );
  });

  it("off Linux the materials stay", () => {
    for (let i = 0; i < 9; i++) screenChange(SLOW);
    expect(ladder.level).toBe(0);
    expect(root.classList.contains(OPAQUE_CLASS)).toBe(false);
  });
});

describe("the card ladder (AW-MOTION-c)", () => {
  it("starts at the fade (card level 1) on a new device", () => {
    expect(new Ladder().card).toBe(1);
  });

  it("drops to the instant swap (0) on the third card miss of the last five, not the second", () => {
    const ladder = new Ladder();
    ladder.recordCard(SLOW_WORST);
    ladder.recordCard(OK);
    ladder.recordCard(SLOW_MEDIAN);
    ladder.recordCard(OK);
    expect(ladder.card).toBe(1);
    ladder.recordCard(SLOW_WORST);
    expect(ladder.card).toBe(0);
  });

  it("counts only the last five card changes, and the budget itself is no miss", () => {
    const ladder = new Ladder();
    ladder.recordCard(SLOW_WORST);
    ladder.recordCard(SLOW_WORST);
    for (let i = 0; i < 3; i++)
      ladder.recordCard({ worst: FRAME_WORST_MS, median: FRAME_MEDIAN_MS });
    ladder.recordCard(SLOW_WORST);
    expect(ladder.card).toBe(1);
  });

  it("stays at 0 on more misses and never steps up by itself", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 3; i++) ladder.recordCard(SLOW_WORST);
    for (let i = 0; i < 9; i++) ladder.recordCard(SLOW_MEDIAN);
    expect(ladder.card).toBe(0);
    for (let i = 0; i < 9; i++) ladder.recordCard(OK);
    expect(ladder.card).toBe(0);
  });

  it("is separate from the screen level: neither ladder's misses move the other", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 9; i++) ladder.recordCard(SLOW_WORST);
    expect([ladder.level, ladder.card]).toEqual([3, 0]);
    const other = new Ladder(null);
    for (let i = 0; i < 9; i++) other.record(SLOW_WORST);
    expect([other.level, other.card]).toEqual([0, 1]);
  });

  it("is remembered on the device beside the screen level, under the one key", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    for (let i = 0; i < 3; i++) ladder.recordCard(SLOW_WORST);
    expect(JSON.parse(localStorage.getItem(LADDER_KEY) ?? "null")).toEqual({
      level: 2,
      opaque: false,
      card: 0,
      ...STAMP,
    });
    const reloaded = new Ladder();
    expect([reloaded.level, reloaded.card]).toEqual([2, 0]);
  });

  it("reads a saved ladder of the old shape ({ level, opaque }) as card level 1", () => {
    localStorage.setItem(LADDER_KEY, saved({ level: 1, opaque: true }));
    const ladder = new Ladder();
    expect([ladder.level, ladder.opaque, ladder.card]).toEqual([1, true, 1]);
  });

  it("reads a bad card value as 1 and keeps the other fields", () => {
    for (const card of ['"0"', "2", "-1", "0.5", "null", "true", "[]"]) {
      const raw = saved({ level: 2, opaque: true, card: JSON.parse(card) as unknown });
      localStorage.setItem(LADDER_KEY, raw);
      const ladder = new Ladder();
      expect([ladder.level, ladder.opaque, ladder.card], raw).toEqual([2, true, 1]);
    }
  });

  it("a screen step down keeps a dropped card level on the device", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 3; i++) ladder.recordCard(SLOW_WORST);
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    expect(new Ladder().card).toBe(0);
  });

  it("reset clears both ladders and the stored key", () => {
    const ladder = new Ladder();
    for (let i = 0; i < 3; i++) ladder.record(SLOW_WORST);
    for (let i = 0; i < 3; i++) ladder.recordCard(SLOW_WORST);
    ladder.recordCard(SLOW_WORST);
    ladder.reset();
    expect([ladder.level, ladder.card]).toEqual([3, 1]);
    expect(localStorage.getItem(LADDER_KEY)).toBeNull();
    // The card misses are forgotten too: two new ones don't drop it.
    ladder.recordCard(SLOW_WORST);
    ladder.recordCard(SLOW_WORST);
    expect(ladder.card).toBe(1);
  });
});

describe("the app's card changes", () => {
  /** One card change whose frames are `times` (ms). */
  function cardChange(times: number[], ran = true) {
    const clock = fakeFrames();
    const stop = probeCard();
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
    resetLadder();
    vi.unstubAllEnvs();
  });

  it("formats the card dev line, rounding up", () => {
    expect(cardLine({ worst: 21.4, median: 15.6, frames: 6, level: 1 })).toBe(
      "[motion] card worst 22 ms median 16 ms level 1",
    );
    expect(cardLine({ worst: 34.4, median: 17, frames: 6, level: 0 })).toBe(
      "[motion] card worst 35 ms median 17 ms level 0",
    );
  });

  it("keeps the last card change beside the last screen change and prints one line", () => {
    const before = motionState();
    cardChange([0, 16, 32, 53]);
    expect(motionState()).toEqual({
      last: before.last,
      level: 3,
      blur: "on",
      lastCard: { worst: 21, median: 16, frames: 3, level: 1 },
      cardLevel: 1,
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith("[motion] card worst 21 ms median 16 ms level 1");
  });

  it("gives a stable snapshot between changes", () => {
    cardChange([0, 16, 32]);
    const first = motionState();
    expect(motionState()).toBe(first);
    cardChange([0, 16, 32]);
    expect(motionState()).not.toBe(first);
  });

  it("tells the listeners about a card change", async () => {
    const { onMotionState } = await import("./frame-probe");
    const listener = vi.fn();
    const off = onMotionState(listener);
    cardChange([0, 16, 32]);
    off();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("records nothing for a change cut short or one with no timed gap", () => {
    const before = motionState();
    cardChange(SLOW, false);
    cardChange([5]);
    cardChange([]);
    expect(motionState()).toBe(before);
    expect(info).not.toHaveBeenCalled();
    for (let i = 0; i < 9; i++) cardChange(SLOW, false);
    expect(ladder.card).toBe(1);
  });

  it("reveals bug: a fade that ended before a second frame is a miss of at least its length", () => {
    for (let i = 0; i < 3; i++) {
      const clock = fakeFrames();
      const stop = probeCard();
      // WebKit under load: the fade starts and ends within the change's first frame.
      clock.frame(5);
      stop(true, 100);
    }
    expect(info).toHaveBeenCalledWith("[motion] card worst 100 ms median 100 ms level 1");
    expect(motionState().cardLevel).toBe(0);
  });

  it("a visible change with no frame at all is one miss of the time it took", () => {
    fakeFrames();
    const now = vi.spyOn(performance, "now").mockReturnValue(5000);
    const stop = probeCard();
    now.mockReturnValue(6010);
    stop(true, 100);
    expect(info).toHaveBeenCalledWith("[motion] card worst 1010 ms median 1010 ms level 1");
  });

  it("prints nothing in production", () => {
    vi.stubEnv("DEV", false);
    cardChange([0, 16, 32]);
    expect(info).not.toHaveBeenCalled();
    expect(motionState().lastCard).not.toBeNull();
  });

  it("drops the app's card level on misses and leaves the screen level alone", () => {
    for (let i = 0; i < 3; i++) cardChange(SLOW);
    expect(motionState().cardLevel).toBe(0);
    expect(motionState().lastCard?.level).toBe(0);
    expect(motionState().level).toBe(3);
    resetLadder();
    expect(motionState().cardLevel).toBe(1);
    expect(localStorage.getItem(LADDER_KEY)).toBeNull();
  });
});

describe("opaque materials (§2.4)", () => {
  afterEach(() => {
    document.documentElement.classList.remove(OPAQUE_CLASS);
  });

  it("are back on <html> after a reload when the device remembers them", async () => {
    localStorage.setItem(LADDER_KEY, saved({ level: 1, opaque: true }));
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

describe("a hidden window (rAF paused) is never slow frames", () => {
  let visibility: DocumentVisibilityState = "visible";
  const setVisibility = (next: DocumentVisibilityState) => {
    visibility = next;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  /** Frames 0 and 16, the window hidden for 5 s, then frames again: one 5 s gap. */
  function hiddenChange(stopOf: () => (ran: boolean) => void) {
    const clock = fakeFrames();
    const stop = stopOf();
    clock.frame(0);
    clock.frame(16);
    setVisibility("hidden");
    setVisibility("visible");
    clock.frame(5016);
    clock.frame(5032);
    stop(true);
  }
  const SLOW = [0, 50, 100, 150];

  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    resetLadder();
    info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  });
  afterEach(() => {
    Reflect.deleteProperty(document, "visibilityState");
    resetLadder();
  });

  it("measureFrames marks a sample hidden when the window hid during it, or was hidden at its start", () => {
    const clock = fakeFrames();
    const during = measureFrames();
    clock.frame(0);
    setVisibility("hidden");
    setVisibility("visible");
    clock.frame(16);
    expect(during.stop()).toEqual({ worst: 16, median: 16, frames: 1, hidden: true });

    visibility = "hidden";
    const atStart = measureFrames();
    expect(atStart.stop().hidden).toBe(true);
  });

  it("measureFrames leaves a sample that never saw the window hidden unmarked, and stops listening at stop", () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    const clock = fakeFrames();
    const probe = measureFrames();
    clock.frame(0);
    clock.frame(16);
    const sample = probe.stop();
    expect(sample.hidden).toBeUndefined();
    const listener = add.mock.calls.find(([type]) => type === "visibilitychange")?.[1];
    expect(listener).toBeTypeOf("function");
    expect(remove).toHaveBeenCalledWith("visibilitychange", listener);
    // Hidden after the stop: the stopped sample's listener is gone, a new one starts clean.
    setVisibility("hidden");
    setVisibility("visible");
    const next = measureFrames();
    expect(next.stop().hidden).toBeUndefined();
  });

  it("probeScreen records nothing for a change during which the window was hidden", () => {
    const before = motionState();
    for (let i = 0; i < 3; i++) hiddenChange(() => probeScreen("today", "deck"));
    expect(ladder.level).toBe(3);
    expect(motionState()).toBe(before);
    expect(info).not.toHaveBeenCalled();
  });

  it("probeCard records nothing for a change during which the window was hidden", () => {
    const before = motionState();
    for (let i = 0; i < 3; i++) hiddenChange(probeCard);
    expect(ladder.card).toBe(1);
    expect(motionState()).toBe(before);
    expect(info).not.toHaveBeenCalled();
  });

  it("slow changes that never saw the window hidden still record and step down", () => {
    for (let i = 0; i < 3; i++) {
      const clock = fakeFrames();
      const stopScreen = probeScreen("today", "deck");
      const stopCard = probeCard();
      for (const t of SLOW) clock.frame(t);
      stopScreen(true);
      stopCard(true);
    }
    expect(ladder.level).toBe(2);
    expect(ladder.card).toBe(0);
    expect(info).toHaveBeenCalledTimes(6);
  });
});
