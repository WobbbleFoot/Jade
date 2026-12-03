// P14.02b: the session uses the custom scheduling script's states when they are ready, and
// A-P11.04: grades from card-frame keys need the answer shown ≥ 250 ms, one grade per card.
import type { QueuedCard } from "../../ipc/bindings";
import type { CustomizedStates } from "./custom-scheduling/runner";
import { StudySession } from "./session";
import { fakeApi, fakeCard } from "./test-fixtures";

async function settle() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function setup(customizer?: (q: QueuedCard) => Promise<CustomizedStates | null>) {
  let now = 1_000_000;
  const f = fakeApi(3);
  const session = new StudySession(f.api, {
    now: () => now,
    ...(customizer ? { customizer } : {}),
  });
  return {
    ...f,
    session,
    tick: (ms: number) => {
      now += ms;
    },
  };
}

const bumpGood = (q: QueuedCard): CustomizedStates => {
  const states = structuredClone(q.states);
  if (states.good.normal && "review" in states.good.normal)
    states.good.normal.review.scheduledDays = 99;
  return { states, customData: { again: "", hard: "", good: '{"k":1}', easy: "" } };
};

describe("StudySession custom scheduling (P14.02b)", () => {
  it("answers with the customised state and customData", async () => {
    const t = setup((q) => Promise.resolve(bumpGood(q)));
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.newState).toEqual({
      normal: { review: expect.objectContaining({ scheduledDays: 99 }) as unknown },
    });
    expect(t.answers[0]?.customData).toBe('{"k":1}');
  });

  it("prefetched cards are customised too", async () => {
    const t = setup((q) => Promise.resolve(bumpGood(q)));
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("good");
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers.map((a) => a.customData)).toEqual(['{"k":1}', '{"k":1}']);
  });

  it("falls back to the core's state when the script hasn't finished (never blocks answering)", async () => {
    const t = setup(() => new Promise(() => undefined));
    await t.session.start();
    await settle();
    const card = t.session.getSnapshot().current?.queued;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.newState).toEqual(card?.states.good);
    expect(t.answers[0]?.customData).toBeNull();
  });

  it("falls back when the script returned null", async () => {
    const t = setup(() => Promise.resolve(null));
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("hard");
    await settle();
    expect(t.answers[0]?.customData).toBeNull();
  });

  it("ignores a result computed from states that have since changed", async () => {
    const t = setup((q) => Promise.resolve(bumpGood(q)));
    await t.session.start();
    await settle();
    // The queue refresh reports new states for the shown card.
    const head = t.queue[0];
    if (head?.states.good.normal && "review" in head.states.good.normal)
      head.states.good.normal.review.scheduledDays = 9;
    const shown = t.session.getSnapshot().current?.queued;
    if (shown) shown.states = structuredClone(head?.states ?? shown.states);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.customData).toBeNull();
  });
});

describe("frame grading guard (A-P11.04)", () => {
  it("ignores frame grades until the answer has been shown for 250 ms", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    expect(t.session.answerFromFrame("good")).toBe(false); // question side
    t.session.reveal();
    t.tick(249);
    expect(t.session.answerFromFrame("good")).toBe(false);
    await settle();
    expect(t.answers).toHaveLength(0);
    t.tick(1);
    expect(t.session.answerFromFrame("good")).toBe(true);
    await settle();
    expect(t.answers).toHaveLength(1);
  });

  it("accepts at most one frame grade per card shown", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    t.session.reveal();
    t.tick(300);
    expect(t.session.answerFromFrame("good")).toBe(true);
    // Next card is on the question side; a burst of frame keys can't grade it.
    expect(t.session.answerFromFrame("good")).toBe(false);
    t.session.reveal();
    expect(t.session.answerFromFrame("easy")).toBe(false);
    await settle();
    expect(t.answers).toHaveLength(1);
  });

  it("host grades (buttons, app keys) are not delayed", async () => {
    const t = setup();
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers).toHaveLength(1);
  });
});

// CUSTOM-SCRIPT-LIVE: a script saved while studying applies to the card on screen and every later
// card, without redrawing the card or leaving the side the user is on.
describe("StudySession.recustomize (CUSTOM-SCRIPT-LIVE)", () => {
  /** A customizer whose answers carry the script "version" they ran with. */
  function versioned() {
    const state = { version: 1, calls: [] as number[], hold: false };
    const held: (() => void)[] = [];
    const customizer = (q: QueuedCard): Promise<CustomizedStates | null> => {
      state.calls.push(q.card.id);
      const v = state.version;
      const result: CustomizedStates = {
        states: q.states,
        customData: { again: "", hard: "", good: `{"v":${String(v)}}`, easy: "" },
      };
      if (!state.hold) return Promise.resolve(result);
      return new Promise((resolve) =>
        held.push(() => {
          resolve(result);
        }),
      );
    };
    return { state, held, customizer };
  }

  it("re-runs the script for the shown and prefetched cards, keeping the revealed answer", async () => {
    const s = versioned();
    const t = setup(s.customizer);
    await t.session.start();
    await settle();
    t.session.reveal();
    const before = t.session.getSnapshot();
    s.state.version = 2;
    s.state.calls = [];
    t.session.recustomize();
    await settle();
    expect(s.state.calls).toEqual([1, 2]);
    // No redraw: the snapshot (phase, slots, rendered card) is the very same object.
    expect(t.session.getSnapshot()).toBe(before);
    t.session.answer("good");
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers.map((a) => a.customData)).toEqual(['{"v":2}', '{"v":2}']);
  });

  it("drops a late result from the old script", async () => {
    const s = versioned();
    const t = setup(s.customizer);
    s.state.hold = true;
    await t.session.start();
    await settle();
    const old = [...s.held];
    s.held.length = 0;
    s.state.version = 2;
    t.session.recustomize();
    for (const release of s.held) release();
    await settle();
    for (const release of old) release(); // the old script's answers arrive last
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.customData).toBe('{"v":2}');
  });

  it("a card whose script run was still in flight is re-run with the new script", async () => {
    const s = versioned();
    const t = setup(s.customizer);
    const render = t.api.render.bind(t.api);
    let renderHeld: (() => void) | null = null;
    t.api.render = (id) =>
      new Promise((resolve) => {
        renderHeld = () => {
          void render(id).then(resolve);
        };
      });
    s.state.hold = true;
    const started = t.session.start();
    await settle();
    // The head card is being customised and rendered, not shown yet.
    expect(t.session.getSnapshot().current).toBeNull();
    expect(s.state.calls).toEqual([1]);
    s.state.version = 2;
    s.state.hold = false;
    t.session.recustomize();
    for (const release of s.held) release(); // the old run answers late
    t.api.render = render;
    (renderHeld as (() => void) | null)?.();
    await started;
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.customData).toBe('{"v":2}');
  });

  it("runs the script once per card even when it gives no result (null)", async () => {
    const calls: number[] = [];
    const t = setup((q) => {
      calls.push(q.card.id);
      return Promise.resolve(null);
    });
    await t.session.start();
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(calls).toEqual([1, 2, 3]);
  });

  it("until the new script answers, answering uses the core's states, never the old script's", async () => {
    const s = versioned();
    const t = setup(s.customizer);
    await t.session.start();
    await settle();
    s.state.hold = true;
    s.state.version = 2;
    t.session.recustomize();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.customData).toBeNull();
  });

  it("start() calls onStart and drops results computed before it", async () => {
    const s = versioned();
    const onStart = vi.fn();
    const f = fakeApi(3);
    const session = new StudySession(f.api, { customizer: s.customizer, onStart });
    s.state.hold = true;
    await session.start();
    expect(onStart).toHaveBeenCalledOnce();
    await settle();
    const old = [...s.held];
    s.held.length = 0;
    s.state.hold = false;
    s.state.version = 2;
    await session.start(); // Undo/Redo in the reviewer reloads the session
    expect(onStart).toHaveBeenCalledTimes(2);
    await settle();
    for (const release of old) release();
    await settle();
    session.reveal();
    session.answer("good");
    await settle();
    expect(f.answers[0]?.customData).toBe('{"v":2}');
  });

  it("start() drops finished results too: after an Undo the new script's states are answered", async () => {
    const s = versioned();
    const t = setup(s.customizer);
    await t.session.start();
    await settle(); // the old script finished for the shown and prefetched cards
    s.state.version = 2;
    s.state.calls = [];
    await t.session.start(); // Undo of a script save restarts the session
    await settle();
    expect(s.state.calls).toEqual([1, 2]);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.customData).toBe('{"v":2}');
  });

  it("after start(), answering before the new run finishes uses the core's states", async () => {
    const s = versioned();
    const t = setup(s.customizer);
    await t.session.start();
    await settle();
    s.state.hold = true;
    await t.session.start();
    await settle();
    const card = t.session.getSnapshot().current?.queued;
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[0]?.newState).toEqual(card?.states.good);
    expect(t.answers[0]?.customData).toBeNull();
  });

  it("a failed run (rejected) is not cached: refreshCurrent runs it again", async () => {
    const calls: number[] = [];
    const t = setup((q) => {
      calls.push(q.card.id);
      return Promise.reject(new Error("script failed"));
    });
    await t.session.start();
    await settle();
    calls.length = 0;
    await t.session.refreshCurrent();
    await settle();
    expect(calls).toEqual([1, 2]);
  });

  // CUSTOM-SCRIPT-RECONCILE: a queue refresh can report new states for the shown card.
  const goodDays = (q: QueuedCard): number => {
    const n = q.states.good.normal;
    return n && "review" in n ? n.review.scheduledDays : -1;
  };
  const withGoodDays = (q: QueuedCard, days: number): QueuedCard => {
    const states = structuredClone(q.states);
    if (states.good.normal && "review" in states.good.normal)
      states.good.normal.review.scheduledDays = days;
    return { ...q, states };
  };
  /** A result tagged with the good-days of the states the script ran on. */
  const tagged = (q: QueuedCard): CustomizedStates => ({
    states: q.states,
    customData: { again: "", hard: "", good: `{"d":${String(goodDays(q))}}`, easy: "" },
  });

  it("fresh states for the shown card from a queue refresh run the script", async () => {
    const t = setup((q) => Promise.resolve(tagged(q)));
    await t.session.start();
    await settle();
    // The refresh after answering card 1 reports new states for card 2 (shown from the prefetch).
    t.queue[1] = withGoodDays(t.queue[1] ?? fakeCard(2), 20);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[1]?.customData).toBe('{"d":20}');
  });

  it("an older run of the same card never overwrites a newer one", async () => {
    const held = new Map<string, () => void>();
    const t = setup(
      (q) =>
        new Promise((resolve) => {
          held.set(`${String(q.card.id)}:${String(goodDays(q))}`, () => {
            resolve(tagged(q));
          });
        }),
    );
    await t.session.start();
    await settle();
    t.queue[1] = withGoodDays(t.queue[1] ?? fakeCard(2), 20);
    t.session.reveal();
    t.session.answer("good");
    await settle();
    held.get("2:20")?.(); // the run on the fresh states answers first
    await settle();
    held.get("2:8")?.(); // the run on the prefetched states answers last
    await settle();
    t.session.reveal();
    t.session.answer("good");
    await settle();
    expect(t.answers[1]?.customData).toBe('{"d":20}');
  });

  it("a null result (no script) is cached: refreshCurrent does not run it again", async () => {
    const calls: number[] = [];
    const t = setup((q) => {
      calls.push(q.card.id);
      return Promise.resolve(null);
    });
    await t.session.start();
    await settle();
    calls.length = 0;
    await t.session.refreshCurrent();
    await settle();
    expect(calls).toEqual([]);
  });
});
