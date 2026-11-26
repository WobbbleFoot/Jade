// P14.02b: the session uses the custom scheduling script's states when they are ready, and
// A-P11.04: grades from card-frame keys need the answer shown ≥ 250 ms, one grade per card.
import type { QueuedCard } from "../../ipc/bindings";
import type { CustomizedStates } from "./custom-scheduling/runner";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

async function settle() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function setup(customizer?: (q: QueuedCard) => Promise<CustomizedStates | null>) {
  let now = 1_000_000;
  const f = fakeApi(3);
  const session = new StudySession(f.api, { now: () => now, ...(customizer ? { customizer } : {}) });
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
  if (states.good.normal && "review" in states.good.normal && states.good.normal.review)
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
    if (head?.states.good.normal && "review" in head.states.good.normal && head.states.good.normal.review)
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
