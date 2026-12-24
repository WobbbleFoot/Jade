// TYPE-FOCUS: the app asks its native side for a turn that the browser counts as the user's own.
import { inUserGesture, USER_GESTURE_EVENT } from "./user-gesture";

const turn = () => window.dispatchEvent(new Event(USER_GESTURE_EVENT));

describe("inUserGesture", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs in the turn that was asked for, once", () => {
    const run = vi.fn();
    const ask = vi.fn(() => Promise.resolve());
    inUserGesture(ask, run);
    expect(ask).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
    turn();
    turn();
    expect(run).toHaveBeenCalledOnce();
  });

  it("gives up when the native side fails, or never answers: no later turn runs it", async () => {
    vi.useFakeTimers();
    const run = vi.fn();
    inUserGesture(() => Promise.reject(new Error("no")), run);
    await vi.advanceTimersByTimeAsync(0);
    turn();
    inUserGesture(() => Promise.resolve(), run);
    await vi.advanceTimersByTimeAsync(1000);
    turn();
    expect(run).not.toHaveBeenCalled();
  });
});
