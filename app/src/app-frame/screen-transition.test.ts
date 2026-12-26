/**
 * AW-MOTION (DESIGN_SYSTEM §2.5 "Screen change"): one door for every route change. Without the
 * View Transitions API it is exactly a plain swap (so every frame test runs as before); with it,
 * one transition per navigation, a newer navigation wins, the direction is on <html>, and the old
 * screen is held at most 150 ms while the new one gets its code and first data.
 */
import {
  cancelScreenChange,
  changeScreen,
  SCREEN_HOLD_MS,
  SNAPSHOT_WAIT_MS,
} from "./screen-transition";

interface FakeTransition {
  skipped: boolean;
  skipTransition: () => void;
  finished: Promise<void>;
  done: Promise<void>;
}

function installFakeApi() {
  const runs: FakeTransition[] = [];
  const api = (update: () => Promise<void> | void) => {
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const run: FakeTransition = {
      skipped: false,
      skipTransition: () => {
        run.skipped = true;
        finish();
      },
      finished,
      done: Promise.resolve(update()).then(() => {
        finish();
      }),
    };
    runs.push(run);
    return run;
  };
  Object.defineProperty(document, "startViewTransition", { value: api, configurable: true });
  return runs;
}

afterEach(() => {
  Reflect.deleteProperty(document, "startViewTransition");
  document.documentElement.removeAttribute("data-nav");
  document.documentElement.removeAttribute("data-screen-kind");
  vi.useRealTimers();
});

describe("changeScreen", () => {
  it("swaps at once, with no transition, where the API doesn't exist", () => {
    const commit = vi.fn();
    void changeScreen({ direction: "forward", commit });
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("without the API, runs `after` once the new screen is ready, not before", async () => {
    const after = vi.fn();
    let release: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    const p = changeScreen({ direction: "forward", commit: vi.fn(), ready: () => ready, after });
    await Promise.resolve();
    expect(after).not.toHaveBeenCalled();
    release();
    await p;
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("without the API, waits for readiness at most 150 ms before `after`", async () => {
    vi.useFakeTimers();
    const after = vi.fn();
    const never = new Promise<void>(() => undefined);
    const p = changeScreen({ direction: "forward", commit: vi.fn(), ready: () => never, after });
    await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS - 10);
    expect(after).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
    await p;
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("leaves no timer behind once the new screen is ready before the hold ends", async () => {
    vi.useFakeTimers();
    const after = vi.fn();
    await changeScreen({
      direction: "forward",
      commit: vi.fn(),
      ready: () => Promise.resolve(),
      after,
    });
    expect(after).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount(), "the hold's timer is cleared").toBe(0);
  });

  it("swaps at once at motion level 0 even where the API exists", () => {
    const runs = installFakeApi();
    const commit = vi.fn();
    void changeScreen({ direction: "forward", commit, level: () => 0 });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(runs).toHaveLength(0);
  });

  it("runs one transition per navigation, commits inside it, and marks the direction", async () => {
    const runs = installFakeApi();
    const commit = vi.fn(() => {
      expect(document.documentElement.getAttribute("data-nav")).toBe("back");
    });
    await changeScreen({ direction: "back", commit });
    expect(runs).toHaveLength(1);
    expect(commit).toHaveBeenCalledTimes(1);
    await runs[0]?.done;
  });

  it("runs `leave` before the transition starts, and not for an instant swap (SMOOTH)", async () => {
    const runs = installFakeApi();
    const leave = vi.fn(() => {
      expect(runs).toHaveLength(0);
    });
    await changeScreen({ direction: "forward", leave, commit: vi.fn() });
    expect(runs).toHaveLength(1);
    expect(leave).toHaveBeenCalledTimes(1);
    await runs[0]?.done;
    await changeScreen({ direction: "forward", leave, commit: vi.fn(), level: () => 0 });
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("marks the incoming screen's kind on <html>, and an instant swap clears both marks", async () => {
    const runs = installFakeApi();
    await changeScreen({ direction: "forward", kind: "tool", commit: vi.fn() });
    expect(document.documentElement.getAttribute("data-screen-kind")).toBe("tool");
    await runs[0]?.done;
    void changeScreen({ direction: "forward", kind: "title", commit: vi.fn(), level: () => 0 });
    expect(document.documentElement.hasAttribute("data-nav")).toBe(false);
    expect(document.documentElement.hasAttribute("data-screen-kind")).toBe(false);
  });

  it("keeps the direction on <html> after the transition finishes, until the next navigation", async () => {
    const runs = installFakeApi();
    await changeScreen({ direction: "forward", commit: vi.fn() });
    await runs[0]?.done;
    await runs[0]?.finished;
    // Let the `finished` handler run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The live screen's `data-enter` parts rise under `html[data-nav="forward"]`; removing it when
    // the snapshot finishes would cancel a rise still running (a jump to the end).
    expect(document.documentElement.getAttribute("data-nav")).toBe("forward");
    await changeScreen({ direction: "back", commit: vi.fn() });
    expect(document.documentElement.getAttribute("data-nav")).toBe("back");
  });

  it("the old snapshot is taken under the previous marks, the swap under the new ones", async () => {
    // The browser captures the old screen after `startViewTransition` is called and before the
    // update callback runs. Marks set before the call restart the old screen's `data-enter` parts
    // (theme.css: a forward change to a title screen rises them from opacity 0), so the old
    // snapshot would be blank.
    const root = document.documentElement;
    root.setAttribute("data-nav", "back");
    root.setAttribute("data-screen-kind", "title");
    const marks = () =>
      `${String(root.getAttribute("data-nav"))}/${String(root.getAttribute("data-screen-kind"))}`;
    const atSnapshot: string[] = [];
    const atCommit: string[] = [];
    let update: () => Promise<void> | void = () => undefined;
    const api = (cb: () => Promise<void> | void) => {
      atSnapshot.push(marks());
      update = cb;
      return { skipTransition: () => undefined, finished: Promise.resolve() };
    };
    Object.defineProperty(document, "startViewTransition", { value: api, configurable: true });

    await changeScreen({
      direction: "forward",
      kind: "title",
      commit: () => atCommit.push(marks()),
    });
    expect(atSnapshot, "marks while the old screen is captured").toEqual(["back/title"]);
    await update();
    expect(atCommit, "marks when the new screen goes in").toEqual(["forward/title"]);

    // From no marks at all (the first navigation), the old screen is captured with none.
    root.removeAttribute("data-nav");
    root.removeAttribute("data-screen-kind");
    await changeScreen({
      direction: "forward",
      kind: "tool",
      commit: () => atCommit.push(marks()),
    });
    expect(atSnapshot.at(-1)).toBe("null/null");
    await update();
    expect(atCommit.at(-1)).toBe("forward/tool");
  });

  it("lets a newer navigation win: the first is skipped or never commits", async () => {
    const runs = installFakeApi();
    const first = vi.fn();
    const second = vi.fn();
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const a = changeScreen({ direction: "forward", commit: first, prepare: () => slow });
    const b = changeScreen({ direction: "forward", commit: second });
    release();
    await Promise.all([a, b]);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(runs.length).toBeLessThanOrEqual(1);
  });

  it("holds the old screen at most 150 ms for the new screen's code", async () => {
    vi.useFakeTimers();
    installFakeApi();
    const commit = vi.fn();
    const never = new Promise<void>(() => undefined);
    const p = changeScreen({ direction: "forward", commit, prepare: () => never });
    await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS - 10);
    expect(commit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
    await p;
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("waits inside the transition for the new screen to be ready, within what is left of the hold", async () => {
    vi.useFakeTimers();
    const runs = installFakeApi();
    const after = vi.fn();
    const never = new Promise<void>(() => undefined);
    const p = changeScreen({ direction: "forward", commit: vi.fn(), ready: () => never, after });
    await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS + 10);
    await p;
    await runs[0]?.done;
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("cancelScreenChange stops a change waiting in the hold from committing", async () => {
    installFakeApi();
    const commit = vi.fn();
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const p = changeScreen({ direction: "forward", commit, prepare: () => slow });
    cancelScreenChange();
    release();
    await p;
    expect(commit).not.toHaveBeenCalled();
  });

  it("a change skipped before its update ran commits nothing and runs no `after`", async () => {
    // The browser still calls a skipped transition's update callback (it runs on a later frame).
    const updates: (() => Promise<void> | void)[] = [];
    const api = (update: () => Promise<void> | void) => {
      updates.push(update);
      return { skipTransition: () => undefined, finished: Promise.resolve() };
    };
    Object.defineProperty(document, "startViewTransition", { value: api, configurable: true });
    const first = { commit: vi.fn(), after: vi.fn() };
    const second = { commit: vi.fn(), after: vi.fn() };
    await changeScreen({ direction: "back", kind: "tool", ...first });
    await changeScreen({ direction: "back", kind: "title", ...second });
    for (const update of updates) await update();
    expect(first.commit).not.toHaveBeenCalled();
    expect(first.after).not.toHaveBeenCalled();
    expect(second.commit).toHaveBeenCalledTimes(1);
    expect(second.after).toHaveBeenCalledTimes(1);
    expect(document.documentElement.getAttribute("data-screen-kind")).toBe("title");
  });

  it.each([
    ["with the View Transitions API", installFakeApi],
    ["without the View Transitions API", () => undefined],
  ])(
    "a change superseded while it waits for readiness runs no `after` (%s)",
    async (_label, setup) => {
      const runs = setup();
      const after = vi.fn();
      let release: () => void = () => undefined;
      const ready = new Promise<void>((resolve) => {
        release = resolve;
      });
      const p = changeScreen({ direction: "forward", commit: vi.fn(), ready: () => ready, after });
      await Promise.resolve();
      const newer = vi.fn();
      const q = changeScreen({ direction: "forward", commit: vi.fn(), after: newer });
      release();
      await Promise.all([p, q, ...(runs ?? []).map((run) => run.done)]);
      expect(after).not.toHaveBeenCalled();
      expect(newer).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["while its wait goes on", false],
    ["after its wait ended", true],
  ])(
    "cancelling a newer change runs the on-show change's `after` once (%s)",
    async (_label, readyFirst) => {
      const runs = installFakeApi();
      const after = vi.fn();
      let release: () => void = () => undefined;
      const ready = new Promise<void>((resolve) => {
        release = resolve;
      });
      // A commits (the fake API runs the update at once) and waits for its screen.
      const a = changeScreen({ direction: "back", commit: vi.fn(), ready: () => ready, after });
      // B starts and waits for its code: A is no longer the latest.
      const commitB = vi.fn();
      void changeScreen({
        direction: "forward",
        commit: commitB,
        prepare: () => new Promise<void>(() => undefined),
        after: vi.fn(),
      });
      if (readyFirst) {
        release();
        await Promise.all([a, runs[0]?.done]);
        expect(after, "withheld while B waits").not.toHaveBeenCalled();
      }
      cancelScreenChange();
      expect(after).toHaveBeenCalledTimes(1);
      release();
      await Promise.all([a, runs[0]?.done]);
      cancelScreenChange();
      expect(after).toHaveBeenCalledTimes(1);
      expect(commitB).not.toHaveBeenCalled();
    },
  );

  it("a cancel after a newer change committed runs no `after` for the screen it replaced", async () => {
    const runs = installFakeApi();
    const first = vi.fn();
    const second = vi.fn();
    await changeScreen({ direction: "forward", commit: vi.fn(), after: first });
    await changeScreen({ direction: "forward", commit: vi.fn(), after: second });
    await Promise.all(runs.map((run) => run.done));
    cancelScreenChange();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  /**
   * A fake API whose transitions keep running after their update (the entrance animates) until
   * the test ends them. `deferUpdate` holds the update callback back as a later frame would.
   */
  function installRunningApi(deferUpdate = false) {
    const runs: { skipped: boolean; update: () => Promise<void> | void }[] = [];
    const api = (update: () => Promise<void> | void) => {
      const run = { skipped: false, update };
      runs.push(run);
      if (!deferUpdate) void update();
      return {
        skipTransition: () => {
          run.skipped = true;
        },
        finished: new Promise<void>(() => undefined),
      };
    };
    Object.defineProperty(document, "startViewTransition", { value: api, configurable: true });
    return runs;
  }

  it("cancelling a change waiting in the hold doesn't cut the on-show screen's entrance", async () => {
    const runs = installRunningApi();
    const afterA = vi.fn();
    let release: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    // A commits (its update runs at once) and its transition is still running.
    const commitA = vi.fn();
    const a = changeScreen({
      direction: "back",
      commit: commitA,
      ready: () => ready,
      after: afterA,
    });
    expect(commitA).toHaveBeenCalledTimes(1);
    // B waits in the hold for its code; then the screen on show (A's) is chosen again.
    const commitB = vi.fn();
    void changeScreen({
      direction: "forward",
      commit: commitB,
      prepare: () => new Promise<void>(() => undefined),
    });
    cancelScreenChange();
    expect(
      runs.map((run) => run.skipped),
      "A's transition",
    ).toEqual([false]);
    expect(afterA).toHaveBeenCalledTimes(1);
    release();
    await a;
    expect(afterA).toHaveBeenCalledTimes(1);
    expect(commitB).not.toHaveBeenCalled();
    expect(runs).toHaveLength(1);
  });

  it("cancelling still skips a transition whose change hasn't committed", async () => {
    const runs = installRunningApi(true);
    const commit = vi.fn();
    await changeScreen({ direction: "forward", commit });
    cancelScreenChange();
    expect(runs.map((run) => run.skipped)).toEqual([true]);
    // The browser still calls a skipped transition's update: it commits nothing.
    await runs[0]?.update();
    expect(commit).not.toHaveBeenCalled();
  });

  it.each([
    ["with the View Transitions API", installFakeApi],
    ["without the View Transitions API", () => undefined],
  ])("a commit that throws still drops the wait for readiness (%s)", async (_label, setup) => {
    const runs = setup();
    const signals: AbortSignal[] = [];
    const ready = (signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<void>(() => undefined);
    };
    const commit = () => {
      throw new Error("commit failed");
    };
    const p = changeScreen({ direction: "forward", commit, ready });
    // Without the API the change itself rejects; with it, the transition's update does.
    await Promise.allSettled([p, ...(runs ?? []).map((run) => run.done)]);
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
  });

  it.each([
    ["with the View Transitions API", installFakeApi],
    ["without the View Transitions API", () => undefined],
  ])(
    "the wait for readiness is dropped once it ends, ready or out of time (%s)",
    async (_label, setup) => {
      vi.useFakeTimers();
      const runs = setup();
      const signals: AbortSignal[] = [];
      const ready = (signal?: AbortSignal) => {
        if (signal) signals.push(signal);
        return new Promise<void>(() => undefined);
      };
      const p = changeScreen({ direction: "forward", commit: vi.fn(), ready });
      await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS - 10);
      expect(signals.map((signal) => signal.aborted)).toEqual([false]);
      await vi.advanceTimersByTimeAsync(20);
      await Promise.all([p, ...(runs ?? []).map((run) => run.done)]);
      expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    },
  );

  /**
   * A-NAV-DATA-WAIT (short wait): painting is paused while the update callback runs, so it waits
   * for the new screen's data at most `SNAPSHOT_WAIT_MS`; slower data fills in place. `after`
   * (scroll, focus) still waits for the screen within the whole hold, outside the callback.
   */
  describe("the short wait for data with painting paused", () => {
    /** A `ready` that resolves `at` ms after the change starts (never, if `at` is null). */
    function readyAt(at: number | null, signals: AbortSignal[] = []) {
      return (ended: AbortSignal) => {
        signals.push(ended);
        return new Promise<void>((resolve) => {
          if (at !== null) setTimeout(resolve, at);
        });
      };
    }
    function settledFlag(run: FakeTransition | undefined) {
      const flag = { settled: false };
      void run?.done.then(() => {
        flag.settled = true;
      });
      return flag;
    }

    it("data slower than the short wait: the callback settles at it, `after` waits for the data", async () => {
      vi.useFakeTimers();
      const runs = installFakeApi();
      const after = vi.fn();
      await changeScreen({ direction: "forward", commit: vi.fn(), ready: readyAt(120), after });
      const callback = settledFlag(runs[0]);
      await vi.advanceTimersByTimeAsync(SNAPSHOT_WAIT_MS + 5);
      expect(callback.settled, "update callback settled by the short wait").toBe(true);
      expect(after).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(120 - SNAPSHOT_WAIT_MS);
      expect(after, "runs once the data is in, before the hold ends").toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS);
      expect(after).toHaveBeenCalledTimes(1);
    });

    it("data faster than the short wait: the callback settles right after it, `after` runs once", async () => {
      vi.useFakeTimers();
      const runs = installFakeApi();
      const after = vi.fn();
      await changeScreen({ direction: "forward", commit: vi.fn(), ready: readyAt(20), after });
      const callback = settledFlag(runs[0]);
      await vi.advanceTimersByTimeAsync(15);
      expect(callback.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(6);
      expect(callback.settled).toBe(true);
      expect(after).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS);
      expect(after).toHaveBeenCalledTimes(1);
    });

    it("data that never comes: the callback settles at the short wait, `after` at the hold's end", async () => {
      vi.useFakeTimers();
      const runs = installFakeApi();
      const after = vi.fn();
      await changeScreen({ direction: "forward", commit: vi.fn(), ready: readyAt(null), after });
      const callback = settledFlag(runs[0]);
      await vi.advanceTimersByTimeAsync(SNAPSHOT_WAIT_MS + 5);
      expect(callback.settled).toBe(true);
      expect(after).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS - SNAPSHOT_WAIT_MS - 15);
      expect(after, "not before the hold ends").not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(20);
      expect(after).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["data at 120 ms", 120, 125],
      ["data that never comes", null, SCREEN_HOLD_MS + 5],
    ])(
      "the wait is dropped when the whole wait ends, not when the callback settles (%s)",
      async (_label, at, endsBy) => {
        vi.useFakeTimers();
        installFakeApi();
        const signals: AbortSignal[] = [];
        await changeScreen({ direction: "forward", commit: vi.fn(), ready: readyAt(at, signals) });
        await vi.advanceTimersByTimeAsync(60);
        expect(signals.map((signal) => signal.aborted)).toEqual([false]);
        await vi.advanceTimersByTimeAsync(endsBy - 60);
        expect(signals.map((signal) => signal.aborted)).toEqual([true]);
      },
    );

    it("a newer navigation during the wait after the callback: only the newer `after` runs", async () => {
      vi.useFakeTimers();
      const runs = installFakeApi();
      const first = vi.fn();
      await changeScreen({
        direction: "forward",
        commit: vi.fn(),
        ready: readyAt(120),
        after: first,
      });
      const callback = settledFlag(runs[0]);
      await vi.advanceTimersByTimeAsync(70);
      expect(callback.settled).toBe(true);
      const second = vi.fn();
      await changeScreen({ direction: "back", commit: vi.fn(), ready: readyAt(10), after: second });
      await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS * 2);
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });

    it("an `after` that throws once the data is in, after the callback, is reported, not left unhandled", async () => {
      // Unhandled, the error would be an unhandled rejection: Vitest fails the run on one.
      vi.useFakeTimers();
      installFakeApi();
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const failure = new Error("restore failed");
      const after = () => {
        throw failure;
      };
      await changeScreen({ direction: "forward", commit: vi.fn(), ready: readyAt(120), after });
      await vi.advanceTimersByTimeAsync(SCREEN_HOLD_MS);
      expect(errors).toHaveBeenCalledWith(expect.stringContaining("frame:"), failure);
    });
  });
});

/**
 * SCREEN-HOLD-OWED-TEST: what the screen on show is owed (its `after`: scroll, focus) runs at most
 * once, and never once a newer change has committed, whichever ends first: the change's own wait
 * for its screen, a cancel, or a newer change. The orders below are every way the three can meet.
 */
describe("a change's `after` runs at most once, never after a newer commit", () => {
  /** A `ready` the test settles by hand. */
  function gate() {
    let open: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { ready: () => ready, open };
  }
  /** Lets every settled promise chain run (no timers). */
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };

  for (const api of [true, false]) {
    const how = api ? "with the View Transitions API" : "without it";

    it(`${how}: commit, cancel, then its own wait ends: once, at the cancel`, async () => {
      if (api) installFakeApi();
      const a = gate();
      const after = vi.fn();
      const p = changeScreen({ direction: "forward", commit: vi.fn(), ready: a.ready, after });
      await flush();
      expect(after).not.toHaveBeenCalled();
      cancelScreenChange();
      expect(after).toHaveBeenCalledTimes(1);
      a.open();
      await p;
      await flush();
      expect(after).toHaveBeenCalledTimes(1);
    });

    it(`${how}: commit, a newer commit, then the first wait ends: only the newer one's`, async () => {
      if (api) installFakeApi();
      const a = gate();
      const b = gate();
      const afterA = vi.fn();
      const afterB = vi.fn();
      const first = changeScreen({
        direction: "forward",
        commit: vi.fn(),
        ready: a.ready,
        after: afterA,
      });
      await flush();
      const second = changeScreen({
        direction: "forward",
        commit: vi.fn(),
        ready: b.ready,
        after: afterB,
      });
      await flush();
      a.open();
      await first;
      await flush();
      expect(afterA).not.toHaveBeenCalled();
      b.open();
      await second;
      await flush();
      expect(afterA).not.toHaveBeenCalled();
      expect(afterB).toHaveBeenCalledTimes(1);
    });

    it(`${how}: its wait ends, then a cancel: once, at the wait`, async () => {
      if (api) installFakeApi();
      const a = gate();
      const after = vi.fn();
      const p = changeScreen({ direction: "forward", commit: vi.fn(), ready: a.ready, after });
      a.open();
      await p;
      await flush();
      expect(after).toHaveBeenCalledTimes(1);
      cancelScreenChange();
      expect(after).toHaveBeenCalledTimes(1);
    });
  }
});
