import { afterEach, describe, expect, it, vi } from "vitest";
import { observeResize } from "./resize";

describe("observeResize (PREACT-RO)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defers the callback to a frame, coalesces bursts and disconnects", () => {
    let fire = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          fire = cb as typeof fire;
        }
        observe = vi.fn();
        disconnect = disconnect;
      },
    );
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const cb = vi.fn();
    const stop = observeResize([document.body], cb);
    fire();
    fire();
    expect(cb).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
    frames[0]?.();
    expect(cb).toHaveBeenCalledOnce();
    stop?.();
    expect(disconnect).toHaveBeenCalled();
  });

  it("returns null without ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    expect(observeResize([], vi.fn())).toBeNull();
  });
});
