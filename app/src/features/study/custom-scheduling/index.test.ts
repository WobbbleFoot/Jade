// CUSTOM-SCRIPT-LIVE: a script saved while studying replaces the one the reviewer runs, without
// leaving the study screen. `refresh()` re-reads it; only changed text swaps the sandbox.
import { describe, expect, it, vi } from "vitest";
import { fakeCard } from "../test-fixtures";
import { scriptCustomizer } from ".";
import type { SandboxReply, ScriptSandbox } from "./runner";

/** A sandbox that "runs" a script by echoing its text into `customData.good.s`. */
function echoSandbox(): ScriptSandbox & { resets: number } {
  return {
    resets: 0,
    run: (script, input) =>
      Promise.resolve({
        ok: true,
        states: input.states,
        customData: { ...input.customData, good: { s: script } },
      }),
    reset() {
      this.resets += 1;
    },
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A script store the test controls: each `load()` call gets its own pending answer. */
function scriptStore() {
  const loads: ReturnType<typeof deferred<string>>[] = [];
  return {
    loads,
    load: () => {
      const d = deferred<string>();
      loads.push(d);
      return d.promise;
    },
  };
}

function setup(initial: string) {
  const store = scriptStore();
  const sandboxes: (ScriptSandbox & { resets: number })[] = [];
  const c = scriptCustomizer(store.load, "D", () => {
    const sb = echoSandbox();
    sandboxes.push(sb);
    return sb;
  });
  const first = c.customize(fakeCard(1));
  store.loads[0]?.resolve(initial);
  return { c, store, sandboxes, first };
}

const scriptOf = (r: Awaited<ReturnType<ReturnType<typeof scriptCustomizer>["customize"]>>) =>
  r?.customData.good ?? null;

describe("scriptCustomizer.refresh (CUSTOM-SCRIPT-LIVE)", () => {
  it("swaps to changed text: the old sandbox is torn down and later cards run the new script", async () => {
    const t = setup("customData.good.v = 1");
    expect(scriptOf(await t.first)).toBe('{"s":"customData.good.v = 1"}');
    const changed = t.c.refresh();
    t.store.loads[1]?.resolve("customData.good.v = 2");
    expect(await changed).toBe(true);
    expect(t.sandboxes).toHaveLength(2);
    expect(t.sandboxes[0]?.resets).toBe(1);
    expect(scriptOf(await t.c.customize(fakeCard(2)))).toBe('{"s":"customData.good.v = 2"}');
  });

  it("unchanged text keeps the sandbox untouched (a focus or unrelated config refetch)", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    const same = t.c.refresh();
    t.store.loads[1]?.resolve("customData.good.v = 1");
    expect(await same).toBe(false);
    expect(t.sandboxes).toHaveLength(1);
    expect(t.sandboxes[0]?.resets).toBe(0);
  });

  it("a failed refresh keeps the current script", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    const failed = t.c.refresh();
    t.store.loads[1]?.reject(new Error("ipc down"));
    expect(await failed).toBe(false);
    expect(t.sandboxes[0]?.resets).toBe(0);
    expect(scriptOf(await t.c.customize(fakeCard(2)))).toBe('{"s":"customData.good.v = 1"}');
  });

  it("the newest refresh wins when an older one answers last", async () => {
    const t = setup("");
    expect(await t.first).toBeNull();
    const older = t.c.refresh();
    const newer = t.c.refresh();
    t.store.loads[2]?.resolve("customData.good.v = 3");
    t.store.loads[1]?.resolve("customData.good.v = 2");
    expect(await newer).toBe(true);
    expect(await older).toBe(false);
    expect(scriptOf(await t.c.customize(fakeCard(2)))).toBe('{"s":"customData.good.v = 3"}');
    expect(t.sandboxes).toHaveLength(1);
  });

  it("customize waits for a refresh in flight", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    void t.c.refresh();
    const during = t.c.customize(fakeCard(2));
    t.store.loads[1]?.resolve("customData.good.v = 2");
    expect(scriptOf(await during)).toBe('{"s":"customData.good.v = 2"}');
  });

  it("clearing the script tears the sandbox down and stops customising", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    const cleared = t.c.refresh();
    t.store.loads[1]?.resolve("  ");
    expect(await cleared).toBe(true);
    expect(t.sandboxes[0]?.resets).toBe(1);
    expect(await t.c.customize(fakeCard(2))).toBeNull();
  });

  it("dispose during a refresh: no sandbox is created afterwards and nothing changes", async () => {
    const t = setup("");
    await t.first;
    const pending = t.c.refresh();
    t.c.dispose();
    t.store.loads[1]?.resolve("customData.good.v = 2");
    expect(await pending).toBe(false);
    expect(t.sandboxes).toHaveLength(0);
  });

  it("a refresh before the first load just loads", async () => {
    const store = scriptStore();
    const c = scriptCustomizer(store.load, "D", echoSandbox);
    const r = c.refresh();
    store.loads[0]?.resolve("customData.good.v = 1");
    expect(await r).toBe(true);
    expect(scriptOf(await c.customize(fakeCard(1)))).toBe('{"s":"customData.good.v = 1"}');
    expect(store.loads).toHaveLength(1);
  });

  it("customize waiting on a superseded load runs the newest script", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    void t.c.refresh();
    const during = t.c.customize(fakeCard(2));
    void t.c.refresh();
    t.store.loads[1]?.resolve("customData.good.v = 2");
    for (let i = 0; i < 10; i += 1) await Promise.resolve(); // the older load settles first
    t.store.loads[2]?.resolve("customData.good.v = 3");
    expect(scriptOf(await during)).toBe('{"s":"customData.good.v = 3"}');
  });

  it("an older load's new text stands when the newer load fails", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    const older = t.c.refresh();
    const during = t.c.customize(fakeCard(2));
    const newer = t.c.refresh();
    t.store.loads[1]?.resolve("customData.good.v = 2");
    t.store.loads[2]?.reject(new Error("ipc down"));
    expect(await older).toBe(true); // the study screen re-runs the shown cards with it
    expect(await newer).toBe(false);
    expect(scriptOf(await during)).toBe('{"s":"customData.good.v = 2"}');
    expect(scriptOf(await t.c.customize(fakeCard(3)))).toBe('{"s":"customData.good.v = 2"}');
  });

  // CUSTOM-SCRIPT-RECONCILE (a): waiting only for the newest load let customize run the old script
  // when that load failed first, and the older load then applied new text nobody re-ran.
  it("customize waits for every pending load: an older load's new text runs when the newer one fails first", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    void t.c.refresh();
    void t.c.refresh();
    const during = t.c.customize(fakeCard(2)); // starts after both reads
    t.store.loads[2]?.reject(new Error("ipc down"));
    for (let i = 0; i < 10; i += 1) await Promise.resolve(); // the newer load settles first
    t.store.loads[1]?.resolve("customData.good.v = 2");
    expect(scriptOf(await during)).toBe('{"s":"customData.good.v = 2"}');
  });

  // STUDY-BACKSTOP-FOLLOW (item 5): a load older than the applied one can never apply, so a hung
  // one must not hold every card's script run.
  it("customize does not wait for an older load once a newer one applied", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    void t.c.refresh(); // never answers
    const newer = t.c.refresh();
    t.store.loads[2]?.resolve("customData.good.v = 3");
    expect(await newer).toBe(true);
    const during = t.c.customize(fakeCard(2));
    const settled = await Promise.race([
      during.then(scriptOf),
      new Promise((r) => setTimeout(r, 20, "waiting")),
    ]);
    expect(settled).toBe('{"s":"customData.good.v = 3"}');
  });

  // Q3: a read that never answers rejects customize after the load timeout (not cached, the
  // card retries on its next showing); its text still applies if it arrives later.
  it("a load that hangs past the timeout rejects customize; a late answer still applies", async () => {
    vi.useFakeTimers();
    try {
      const store = scriptStore();
      const c = scriptCustomizer(store.load, "D", echoSandbox, {
        loadTimeoutMs: 50,
        warn: vi.fn(),
      });
      const first = c.customize(fakeCard(1));
      const outcome = first.then(
        () => "resolved",
        () => "rejected",
      );
      await vi.advanceTimersByTimeAsync(50);
      expect(await outcome).toBe("rejected");
      store.loads[0]?.resolve("customData.good.v = 1");
      await vi.advanceTimersByTimeAsync(0);
      expect(scriptOf(await c.customize(fakeCard(2)))).toBe('{"s":"customData.good.v = 1"}');
      expect(store.loads).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // r1 Must 2: a card is never cached from a load that hasn't settled. A timed-out read stays
  // pending, so every customize keeps rejecting (not cached) until it settles.
  describe("after a load timed out but before it settles", () => {
    const timedOut = async (initial: string | null) => {
      const store = scriptStore();
      const warn = vi.fn();
      const c = scriptCustomizer(store.load, "D", echoSandbox, { loadTimeoutMs: 50, warn });
      if (initial !== null) {
        const first = c.customize(fakeCard(1));
        store.loads[0]?.resolve(initial);
        await first;
        void c.refresh(); // the Undo / backstop restart re-read, which hangs
      }
      const waiting = c.customize(fakeCard(2)).catch(() => "rejected");
      await vi.advanceTimersByTimeAsync(50);
      expect(await waiting).toBe("rejected");
      return { c, store, warn, late: store.loads.at(-1) };
    };
    const outcome = (p: Promise<unknown>) =>
      p.then(
        (r) => r,
        () => "rejected",
      );

    it("first load: customize rejects rather than caching 'no script'", async () => {
      vi.useFakeTimers();
      try {
        const t = await timedOut(null);
        expect(await outcome(t.c.customize(fakeCard(3)))).toBe("rejected");
        t.late?.resolve("customData.good.v = 1");
        await vi.advanceTimersByTimeAsync(0);
        expect(scriptOf(await t.c.customize(fakeCard(4)))).toBe('{"s":"customData.good.v = 1"}');
      } finally {
        vi.useRealTimers();
      }
    });

    it("restart refresh: customize rejects rather than caching the old script's result", async () => {
      vi.useFakeTimers();
      try {
        const t = await timedOut("customData.good.v = 1");
        expect(await outcome(t.c.customize(fakeCard(3)))).toBe("rejected");
        t.late?.resolve("customData.good.v = 2");
        await vi.advanceTimersByTimeAsync(0);
        expect(scriptOf(await t.c.customize(fakeCard(4)))).toBe('{"s":"customData.good.v = 2"}');
      } finally {
        vi.useRealTimers();
      }
    });

    it("a late read that fails keeps the current script", async () => {
      vi.useFakeTimers();
      try {
        const t = await timedOut("customData.good.v = 1");
        t.late?.reject(new Error("ipc down"));
        await vi.advanceTimersByTimeAsync(0);
        expect(scriptOf(await t.c.customize(fakeCard(4)))).toBe('{"s":"customData.good.v = 1"}');
      } finally {
        vi.useRealTimers();
      }
    });

    // r1 Should 6: a load timeout warns like a run timeout does, once per timed-out read.
    it("warns once per timed-out read, however many cards wait on it", async () => {
      vi.useFakeTimers();
      try {
        const t = await timedOut(null);
        await outcome(t.c.customize(fakeCard(3)));
        await vi.advanceTimersByTimeAsync(500);
        expect(t.warn).toHaveBeenCalledOnce();
        expect(t.warn.mock.calls[0]?.[0]).toContain("timeout");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // STUDY-BACKSTOP-FOLLOW-b: only a timed-out load that can still apply new text rejects.
  describe("loads that time out once a newer one applied, and late text", () => {
    const outcome = (p: Promise<unknown>) =>
      p.then(
        (r) => r,
        () => "rejected",
      );
    /** A customizer with "customData.good.v = 1" applied (load 0) and fake timers on. */
    const applied = async (onLateApply?: () => void) => {
      const store = scriptStore();
      const warn = vi.fn();
      const c = scriptCustomizer(store.load, "D", echoSandbox, {
        loadTimeoutMs: 50,
        warn,
        ...(onLateApply ? { onLateApply } : {}),
      });
      const first = c.customize(fakeCard(1));
      store.loads[0]?.resolve("customData.good.v = 1");
      await first;
      return { c, store, warn };
    };

    it("a load that times out after a newer one applied does not reject a customize waiting on it", async () => {
      vi.useFakeTimers();
      try {
        const t = await applied();
        void t.c.refresh(); // load 1: hangs
        const during = t.c.customize(fakeCard(2)).catch(() => null); // waits on load 1
        await vi.advanceTimersByTimeAsync(20);
        const newer = t.c.refresh(); // load 2
        t.store.loads[2]?.resolve("customData.good.v = 3");
        expect(await newer).toBe(true);
        await vi.advanceTimersByTimeAsync(50); // load 1 times out: it can never apply now
        expect(scriptOf(await during)).toBe('{"s":"customData.good.v = 3"}');
      } finally {
        vi.useRealTimers();
      }
    });

    it("no load-timeout warning for a read a newer one superseded, or after dispose", async () => {
      vi.useFakeTimers();
      try {
        const t = await applied();
        void t.c.refresh(); // load 1: hangs
        const newer = t.c.refresh();
        t.store.loads[2]?.resolve("customData.good.v = 3");
        await newer;
        await vi.advanceTimersByTimeAsync(50);
        expect(t.warn).not.toHaveBeenCalled();
        void t.c.refresh(); // load 3: hangs
        t.c.dispose();
        await vi.advanceTimersByTimeAsync(50);
        expect(t.warn).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("late changed text from a load that rejected a customize calls onLateApply; that refresh answers false", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const t = await applied(onLateApply);
        const late = t.c.refresh(); // the restart re-read, which hangs
        const during = outcome(t.c.customize(fakeCard(2)));
        await vi.advanceTimersByTimeAsync(50);
        expect(await during).toBe("rejected");
        t.store.loads[1]?.resolve("customData.good.v = 2");
        // One re-run of the shown cards, not two: the caller of `refresh` does not also re-run.
        expect(await late).toBe(false);
        expect(onLateApply).toHaveBeenCalledOnce();
        expect(scriptOf(await t.c.customize(fakeCard(3)))).toBe('{"s":"customData.good.v = 2"}');
      } finally {
        vi.useRealTimers();
      }
    });

    it("first load: late text after a rejected customize calls onLateApply", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const store = scriptStore();
        const c = scriptCustomizer(store.load, "D", echoSandbox, {
          loadTimeoutMs: 50,
          warn: vi.fn(),
          onLateApply,
        });
        const first = outcome(c.customize(fakeCard(1)));
        await vi.advanceTimersByTimeAsync(50);
        expect(await first).toBe("rejected");
        store.loads[0]?.resolve("customData.good.v = 1");
        await vi.advanceTimersByTimeAsync(0);
        expect(onLateApply).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    // r1 Must 1a: a restart's re-read (Undo/Redo/retry) times out, then the same text lands. The
    // cards that gave up ran with the core's states, so they run again though nothing changed.
    it("unchanged late text from a read that rejected a customize calls onLateApply once", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const t = await applied(onLateApply);
        const late = t.c.refresh(); // the restart re-read, which hangs
        const during = outcome(t.c.customize(fakeCard(2)));
        await vi.advanceTimersByTimeAsync(50);
        expect(await during).toBe("rejected");
        t.store.loads[1]?.resolve("customData.good.v = 1");
        expect(await late).toBe(false);
        expect(onLateApply).toHaveBeenCalledOnce();
        expect(scriptOf(await t.c.customize(fakeCard(3)))).toBe('{"s":"customData.good.v = 1"}');
      } finally {
        vi.useRealTimers();
      }
    });

    // r1 Must 1b: load 1 times out while a newer load 2 is still pending. The customize is
    // rejected for load 1, but load 2 is the one that applies; load 1 can never apply after it.
    it("a newer load that applies after an older one rejected a customize calls onLateApply once", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const t = await applied(onLateApply);
        const older = t.c.refresh(); // load 1: hangs, times out at 50 ms
        await vi.advanceTimersByTimeAsync(20);
        const newer = t.c.refresh(); // load 2: pending, times out at 70 ms
        const during = outcome(t.c.customize(fakeCard(2)));
        await vi.advanceTimersByTimeAsync(30);
        expect(await during).toBe("rejected");
        t.store.loads[2]?.resolve("customData.good.v = 3");
        expect(await newer).toBe(false);
        expect(onLateApply).toHaveBeenCalledOnce();
        t.store.loads[1]?.resolve("customData.good.v = 2");
        expect(await older).toBe(false);
        expect(onLateApply).toHaveBeenCalledOnce();
        expect(scriptOf(await t.c.customize(fakeCard(3)))).toBe('{"s":"customData.good.v = 3"}');
      } finally {
        vi.useRealTimers();
      }
    });

    // STUDY-LATE-READ-FAIL: the read that rejected a customize fails, and no other read can still
    // apply. Nothing would ever re-run the cards that kept the core's states, and the next refresh
    // with changed text would answer false (its caller would not re-run them either).
    it("a timed-out read that later fails calls onLateApply once; that refresh answers false", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const t = await applied(onLateApply);
        const late = t.c.refresh(); // the restart re-read, which hangs
        const during = outcome(t.c.customize(fakeCard(2)));
        await vi.advanceTimersByTimeAsync(50);
        expect(await during).toBe("rejected");
        t.store.loads[1]?.reject(new Error("ipc down"));
        expect(await late).toBe(false);
        expect(onLateApply).toHaveBeenCalledOnce();
        // The current script stays and runs.
        expect(scriptOf(await t.c.customize(fakeCard(3)))).toBe('{"s":"customData.good.v = 1"}');
        // The stretch is over: a later changed text is the refresh caller's to re-run.
        const later = t.c.refresh();
        t.store.loads[2]?.resolve("customData.good.v = 2");
        expect(await later).toBe(true);
        expect(onLateApply).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    // STUDY-LATE-READ-FAIL: a failed read leaves the re-run to another read that can still apply.
    it("a failed read waits for a newer read that can still apply: one onLateApply, from the apply", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const t = await applied(onLateApply);
        const older = t.c.refresh(); // load 1: hangs, times out at 50 ms
        await vi.advanceTimersByTimeAsync(20);
        const newer = t.c.refresh(); // load 2: pending
        const during = outcome(t.c.customize(fakeCard(2)));
        await vi.advanceTimersByTimeAsync(30);
        expect(await during).toBe("rejected");
        t.store.loads[1]?.reject(new Error("ipc down"));
        expect(await older).toBe(false);
        expect(onLateApply).not.toHaveBeenCalled(); // load 2 may still apply
        t.store.loads[2]?.resolve("customData.good.v = 3");
        expect(await newer).toBe(false); // re-run by onLateApply, not by the refresh caller
        expect(onLateApply).toHaveBeenCalledOnce();
        expect(scriptOf(await t.c.customize(fakeCard(3)))).toBe('{"s":"customData.good.v = 3"}');
      } finally {
        vi.useRealTimers();
      }
    });

    it("a failed newer read waits for an older read that can still apply: one onLateApply, from the apply", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const t = await applied(onLateApply);
        const older = t.c.refresh(); // load 1: hangs, times out at 50 ms
        await vi.advanceTimersByTimeAsync(20);
        const newer = t.c.refresh(); // load 2: pending
        const during = outcome(t.c.customize(fakeCard(2)));
        await vi.advanceTimersByTimeAsync(30);
        expect(await during).toBe("rejected");
        t.store.loads[2]?.reject(new Error("ipc down"));
        expect(await newer).toBe(false);
        expect(onLateApply).not.toHaveBeenCalled(); // load 1 may still apply (RECONCILE)
        t.store.loads[1]?.resolve("customData.good.v = 2");
        expect(await older).toBe(false);
        expect(onLateApply).toHaveBeenCalledOnce();
        expect(scriptOf(await t.c.customize(fakeCard(3)))).toBe('{"s":"customData.good.v = 2"}');
      } finally {
        vi.useRealTimers();
      }
    });

    // Guard (passes before and after STUDY-LATE-READ-FAIL): no rejected customize, no re-run.
    it("guard: a timed-out read that fails after rejecting no customize calls no onLateApply", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const t = await applied(onLateApply);
        const late = t.c.refresh();
        await vi.advanceTimersByTimeAsync(50); // timed out, but no card waited on it
        t.store.loads[1]?.reject(new Error("ipc down"));
        expect(await late).toBe(false);
        expect(onLateApply).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("no onLateApply for changed late text that rejected no customize", async () => {
      vi.useFakeTimers();
      try {
        const onLateApply = vi.fn();
        const t = await applied(onLateApply);
        const late = t.c.refresh();
        await vi.advanceTimersByTimeAsync(50); // timed out, but no card waited on it
        t.store.loads[1]?.resolve("customData.good.v = 2");
        expect(await late).toBe(true);
        expect(onLateApply).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    // r1 Should 5: a throwing listener can't reject the load, `refresh` or a waiting customize.
    it("an onLateApply that throws is warned about; the refresh still answers", async () => {
      vi.useFakeTimers();
      try {
        const t = await applied(() => {
          throw new Error("listener broke");
        });
        const late = t.c.refresh();
        const during = outcome(t.c.customize(fakeCard(2)));
        await vi.advanceTimersByTimeAsync(50);
        expect(await during).toBe("rejected");
        t.warn.mockClear();
        t.store.loads[1]?.resolve("customData.good.v = 2");
        expect(await outcome(late)).toBe(false);
        expect(t.warn).toHaveBeenCalledOnce();
        expect(t.warn.mock.calls[0]?.[0]).toContain("listener broke");
        expect(scriptOf(await t.c.customize(fakeCard(3)))).toBe('{"s":"customData.good.v = 2"}');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("first load: a refresh that fails first does not make customize answer 'no script'", async () => {
    const store = scriptStore();
    const c = scriptCustomizer(store.load, "D", echoSandbox);
    const first = c.customize(fakeCard(1)); // starts the first read
    void c.refresh(); // the session restarted (onStart)
    const during = c.customize(fakeCard(2));
    store.loads[1]?.reject(new Error("ipc down"));
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    store.loads[0]?.resolve("customData.good.v = 1");
    expect(scriptOf(await during)).toBe('{"s":"customData.good.v = 1"}');
    expect(scriptOf(await first)).toBe('{"s":"customData.good.v = 1"}');
  });

  it("customize after dispose answers null without reading the script", async () => {
    const store = scriptStore();
    const c = scriptCustomizer(store.load, "D", echoSandbox);
    c.dispose();
    const r = c.customize(fakeCard(1));
    expect(store.loads).toHaveLength(0);
    expect(await r).toBeNull();
  });

  it("refresh after dispose answers false without reading the script", async () => {
    const t = setup("customData.good.v = 1");
    await t.first;
    t.c.dispose();
    const r = t.c.refresh();
    expect(t.store.loads).toHaveLength(1);
    expect(await r).toBe(false);
  });
});

describe("scriptCustomizer.customize results (CUSTOM-SCRIPT-LIVE)", () => {
  const replying = (reply: SandboxReply) =>
    scriptCustomizer(
      () => Promise.resolve("customData.good.v = 1"),
      "D",
      () => ({ run: () => Promise.resolve(reply), reset: () => undefined }),
    );

  // Guard: a run that timed out or was cut short may succeed next time.
  it.each(["timeout", "reset"])(
    "a run that ended in %s (tagged retry) rejects, so the session does not keep its fallback",
    async (error) => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await expect(
        replying({ ok: false, error, retry: true }).customize(fakeCard(1)),
      ).rejects.toThrow();
    },
  );

  // CUSTOM-SCRIPT-RECONCILE (b): the same states fail the same way again, so the session keeps it.
  it.each<[string, SandboxReply]>([
    ["throws", { ok: false, error: "boom" }],
    ["returns bad output", { ok: true, states: {}, customData: 5 }],
  ])("a script that %s resolves null (the session caches it)", async (_name, reply) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await replying(reply).customize(fakeCard(1))).toBeNull();
  });

  it("no script set resolves null (nothing to run, safe to keep)", async () => {
    const c = scriptCustomizer(() => Promise.resolve(""), "D", echoSandbox);
    expect(await c.customize(fakeCard(1))).toBeNull();
  });
});
