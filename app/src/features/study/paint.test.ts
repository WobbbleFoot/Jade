// The wait the study session uses before its queue refresh (§2.5, §5.3: the next card's first
// frames are not held up). Frames are driven by hand; the fallback by fake timers.
import { afterNextPaint } from "./paint";

describe("afterNextPaint", () => {
  let frames: FrameRequestCallback[] = [];
  beforeEach(() => {
    frames = [];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const frame = () => {
    const due = frames;
    frames = [];
    for (const cb of due) cb(0);
  };

  it("resolves in the task after the given number of frames, not before", async () => {
    let done = false;
    void afterNextPaint(2).then(() => {
      done = true;
    });
    frame();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    frame();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it("does not wait forever when no frame comes (a hidden window)", async () => {
    let done = false;
    void afterNextPaint(2).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(99);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });
});
