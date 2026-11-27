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
          easeFactor: null,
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
