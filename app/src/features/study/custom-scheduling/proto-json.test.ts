// P14.02b round 1: scripts see the reference's `SchedulingStates.toJson({emitDefaultValues: true})`.
import type { CardState, SchedulingStates } from "../../../ipc/bindings";
import { fakeCard } from "../test-fixtures";
import { fromProtoJson, toProtoJson } from "./proto-json";
import { schedulingContext } from "./runner";
import { validateStates } from "./validate";

describe("SchedulingContext (ctx)", () => {
  it("golden: SM-2 card omits the optional FSRS fields", () => {
    expect(schedulingContext(fakeCard(7), "Spanish")).toEqual({ deckName: "Spanish", seed: 8 });
  });

  it("golden: FSRS card carries decay and desiredRetention", () => {
    const q = fakeCard(7);
    q.card.data = { s: 3.2, d: 5, decay: 0.1542, dr: 0.9 };
    const ctx = schedulingContext(q, "Spanish");
    expect(ctx).toEqual({ deckName: "Spanish", seed: 8, decay: 0.1542, desiredRetention: 0.9 });
    expect(Object.keys(ctx)).toEqual(["deckName", "seed", "decay", "desiredRetention"]);
  });
});

describe("proto JSON adapter", () => {
  it("golden: the JSON a script sees for a review card", () => {
    const q = fakeCard(7);
    expect(toProtoJson(q.states, '{"c":1}')).toMatchInlineSnapshot(`
      {
        "again": {
          "customData": "{"c":1}",
          "normal": {
            "review": {
              "easeFactor": 2.5,
              "elapsedDays": 0,
              "lapses": 0,
              "leeched": false,
              "scheduledDays": 0,
            },
          },
        },
        "current": {
          "customData": "{"c":1}",
          "normal": {
            "review": {
              "easeFactor": 2.5,
              "elapsedDays": 0,
              "lapses": 0,
              "leeched": false,
              "scheduledDays": 3,
            },
          },
        },
        "easy": {
          "customData": "{"c":1}",
          "normal": {
            "review": {
              "easeFactor": 2.5,
              "elapsedDays": 0,
              "lapses": 0,
              "leeched": false,
              "scheduledDays": 12,
            },
          },
        },
        "good": {
          "customData": "{"c":1}",
          "normal": {
            "review": {
              "easeFactor": 2.5,
              "elapsedDays": 0,
              "lapses": 0,
              "leeched": false,
              "scheduledDays": 8,
            },
          },
        },
        "hard": {
          "customData": "{"c":1}",
          "normal": {
            "review": {
              "easeFactor": 2.5,
              "elapsedDays": 0,
              "lapses": 0,
              "leeched": false,
              "scheduledDays": 4,
            },
          },
        },
      }
    `);
  });

  it("golden: defaults, relearning, FSRS memory and filtered states", () => {
    const relearn: CardState = {
      normal: {
        relearning: {
          learning: {
            remainingSteps: 1,
            scheduledSecs: 600,
            elapsedSecs: 0,
            memoryState: { stability: 2.5, difficulty: null },
          },
          review: {
            scheduledDays: 1,
            elapsedDays: 0,
            easeFactor: null,
            lapses: 1,
            leeched: false,
            memoryState: null,
          },
        },
      },
    };
    const states: SchedulingStates = {
      current: { normal: { new: { position: 0 } } },
      again: relearn,
      hard: { filtered: { preview: { scheduledSecs: 0, finished: false } } },
      good: { filtered: { rescheduling: { originalState: { new: { position: 4 } } } } },
      easy: relearn,
    };
    const json = toProtoJson(states, null);
    expect(json["current"]).toEqual({ normal: { new: { position: 0 } } });
    expect(json["again"]).toEqual({
      normal: {
        relearning: {
          review: { scheduledDays: 1, elapsedDays: 0, easeFactor: 0, lapses: 1, leeched: false },
          learning: {
            remainingSteps: 1,
            scheduledSecs: 600,
            elapsedSecs: 0,
            memoryState: { stability: 2.5, difficulty: 0 },
          },
        },
      },
    });
    expect(json["hard"]).toEqual({ filtered: { preview: { scheduledSecs: 0, finished: false } } });
    expect(json["good"]).toEqual({
      filtered: { rescheduling: { originalState: { new: { position: 4 } } } },
    });
    // Never protobuf-es `{case, value}` objects.
    expect(JSON.stringify(json)).not.toContain('"case"');
  });

  it("round-trips an unedited script view to the original states", () => {
    const q = fakeCard(7);
    const back = fromProtoJson(structuredClone(toProtoJson(q.states, '{"c":1}')), q.states);
    expect(validateStates(back, q.states)).toEqual(q.states);
  });

  it("accepts edits and missing defaults; rejects unknown fields, two oneof members and an edited current", () => {
    const q = fakeCard(7);
    const view = (): Record<string, Record<string, unknown>> =>
      structuredClone(toProtoJson(q.states, null)) as Record<string, Record<string, unknown>>;
    const edited = view();
    edited["good"] = { normal: { review: { scheduledDays: 30 } } };
    expect(validateStates(fromProtoJson(edited, q.states), q.states)?.good).toEqual({
      normal: {
        review: {
          scheduledDays: 30,
          elapsedDays: 0,
          easeFactor: 0,
          lapses: 0,
          leeched: false,
          memoryState: null,
        },
      },
    });
    const unknown = view();
    unknown["good"] = { normal: { review: { scheduledDays: 30, bogus: 1 } } };
    expect(fromProtoJson(unknown, q.states)).toBeNull();
    const both = view();
    both["good"] = { normal: { new: { position: 1 }, review: {} } };
    expect(fromProtoJson(both, q.states)).toBeNull();
    const current = view();
    current["current"] = { normal: { review: { scheduledDays: 99 } } };
    expect(fromProtoJson(current, q.states)).toBeNull();
  });
});

// SCRIPT-BOUNDS: core refuses the grade for any of these, so the card keeps its own schedule.
describe("what core cannot take", () => {
  const U32_MAX = 4_294_967_295;
  const memory = { stability: 2.5, difficulty: 5 };
  const learning = {
    remainingSteps: 1,
    scheduledSecs: 600,
    elapsedSecs: 5,
    memoryState: memory,
  };
  const review = {
    scheduledDays: 3,
    elapsedDays: 1,
    easeFactor: 2.5,
    lapses: 1,
    leeched: false,
    memoryState: memory,
  };
  const normal = (state: object) => ({ normal: state });
  const rescheduling = (originalState: object) => ({
    filtered: { rescheduling: { originalState } },
  });
  const preview = { filtered: { preview: { scheduledSecs: 60, finished: false } } };
  /** The states with `state` on Good, for a card in a normal or in a filtered deck. */
  const check = (state: object, card = normal({ review }) as object) => {
    const original = {
      current: card,
      again: card,
      hard: card,
      good: card,
      easy: card,
    } as SchedulingStates;
    return validateStates({ ...original, good: state }, original);
  };

  type Field = [string, (n: number) => object, object?];
  const whole: Field[] = [
    ["new position", (n) => normal({ new: { position: n } })],
    ["learning steps", (n) => normal({ learning: { ...learning, remainingSteps: n } })],
    ["learning delay", (n) => normal({ learning: { ...learning, scheduledSecs: n } })],
    ["learning time", (n) => normal({ learning: { ...learning, elapsedSecs: n } })],
    ["review interval", (n) => normal({ review: { ...review, scheduledDays: n } })],
    ["review days", (n) => normal({ review: { ...review, elapsedDays: n } })],
    ["review lapses", (n) => normal({ review: { ...review, lapses: n } })],
    [
      "relearning delay",
      (n) => normal({ relearning: { learning: { ...learning, scheduledSecs: n }, review } }),
    ],
    [
      "relearning interval",
      (n) => normal({ relearning: { learning, review: { ...review, scheduledDays: n } } }),
    ],
    [
      "preview delay",
      (n) => ({ filtered: { preview: { scheduledSecs: n, finished: false } } }),
      preview,
    ],
    [
      "rescheduled interval",
      (n) => rescheduling({ review: { ...review, scheduledDays: n } }),
      rescheduling({ review }),
    ],
  ];
  it.each(whole)("%s: the largest u32 passes, one more does not", (_name, state, card) => {
    expect(check(state(U32_MAX), card)?.good).toEqual(state(U32_MAX));
    expect(check(state(U32_MAX + 1), card)).toBeNull();
    expect(check(state(1e300), card)).toBeNull();
  });

  const F32_MAX = 3.4028234663852886e38;
  const decimal: Field[] = [
    ["ease", (n) => normal({ review: { ...review, easeFactor: n } })],
    [
      "stability",
      (n) => normal({ review: { ...review, memoryState: { ...memory, stability: n } } }),
    ],
    [
      "difficulty",
      (n) => normal({ learning: { ...learning, memoryState: { ...memory, difficulty: n } } }),
    ],
  ];
  it.each(decimal)("%s: the largest f32 passes, a larger number does not", (_name, state) => {
    expect(check(state(F32_MAX))?.good).toEqual(state(F32_MAX));
    expect(check(state(1e39))).toBeNull();
    expect(check(state(-1e39))).toBeNull();
  });

  it.each(decimal)("%s: no number at all", (_name, state) => {
    expect(check(state(null as unknown as number))).toBeNull();
  });

  it("a filtered state for a card in a normal deck, and the other way round", () => {
    const filtered = [preview, rescheduling({ review })];
    for (const state of filtered) {
      expect(check(state)).toBeNull();
      for (const card of filtered) {
        expect(check(state, card)?.good).toEqual(state);
        expect(check(normal({ review }), card)).toBeNull();
      }
    }
    expect(check(normal({ learning }))?.good).toEqual(normal({ learning }));
  });
});
