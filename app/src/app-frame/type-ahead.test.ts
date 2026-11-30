/**
 * Type-ahead (PREACT-FOCUS): keys typed between the palette shortcut and the palette input having
 * focus are recorded, not delivered to the page.
 */
import { armTypeAhead, disarmTypeAhead, drainTypeAhead } from "./type-ahead";

function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
}

afterEach(() => {
  disarmTypeAhead();
  vi.useRealTimers();
});

describe("type-ahead", () => {
  it("records printable keys, Backspace and Escape, and keeps them from the page", () => {
    const reachedPage = vi.fn();
    document.addEventListener("keydown", reachedPage);
    armTypeAhead();
    press("s");
    press("y");
    press("x");
    press("Backspace");
    press("n");
    const escape = press("Escape");
    expect(drainTypeAhead()).toEqual({ text: "syn", escape: true });
    expect(escape.defaultPrevented).toBe(true);
    expect(reachedPage).not.toHaveBeenCalled();
    document.removeEventListener("keydown", reachedPage);
  });

  it("drains once: a second drain is empty", () => {
    armTypeAhead();
    press("a");
    drainTypeAhead();
    expect(drainTypeAhead()).toEqual({ text: "", escape: false });
  });

  it("leaves shortcuts and unarmed keys alone", () => {
    const shortcut = (() => {
      armTypeAhead();
      return press("k", { ctrlKey: true });
    })();
    expect(shortcut.defaultPrevented).toBe(false);
    expect(drainTypeAhead().text).toBe("");
    disarmTypeAhead();
    const after = press("q");
    expect(after.defaultPrevented).toBe(false);
    expect(drainTypeAhead().text).toBe("");
  });

  it("stops recording when nothing claims the buffer", () => {
    vi.useFakeTimers();
    armTypeAhead();
    vi.advanceTimersByTime(5000);
    expect(press("q").defaultPrevented).toBe(false);
  });

  it("still delivers the keys to a palette that mounts 4.9 s after the shortcut", () => {
    vi.useFakeTimers();
    const reachedPage = vi.fn();
    document.addEventListener("keydown", reachedPage);
    armTypeAhead();
    press("s");
    vi.advanceTimersByTime(4900);
    press("Escape");
    expect(drainTypeAhead()).toEqual({ text: "s", escape: true });
    expect(reachedPage).not.toHaveBeenCalled();
    document.removeEventListener("keydown", reachedPage);
  });

  it("drops the keys and removes its listener when 5 s pass unclaimed", () => {
    vi.useFakeTimers();
    const reachedPage = vi.fn();
    document.addEventListener("keydown", reachedPage);
    armTypeAhead();
    press("s");
    vi.advanceTimersByTime(5000);
    expect(drainTypeAhead()).toEqual({ text: "", escape: false });
    const after = press("q");
    expect(after.defaultPrevented).toBe(false);
    expect(reachedPage).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", reachedPage);
  });

  it("re-arming extends the window instead of starting a second one", () => {
    vi.useFakeTimers();
    armTypeAhead();
    press("a");
    vi.advanceTimersByTime(3000);
    armTypeAhead();
    vi.advanceTimersByTime(3000);
    expect(press("b").defaultPrevented).toBe(true);
    expect(drainTypeAhead().text).toBe("ab");
  });
});
