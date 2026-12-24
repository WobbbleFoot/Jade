/**
 * Adapter between our `SchedulingStates` contract and the JSON a custom scheduling script sees
 * in the reference: `SchedulingStates.toJson({ emitDefaultValues: true })` of the protobuf-es
 * message `scheduler.SchedulingStates` (the reference's scheduler.proto, `SchedulingState`).
 *
 * Proto JSON rules applied: camelCase field names; every non-optional scalar present with its
 * default (0 / false); oneofs as the name of the set field (`normal.review`, never
 * `{case, value}`); `optional` fields (`memoryState`, `customData`) and unset messages omitted.
 *
 * Differences from our contract handled here:
 * - `easeFactor` (proto `float`, default 0) ↔ ours `number | null` (null → 0; 0 stays 0, since core
 *   takes no null here);
 * - `memoryState` (proto `optional FsrsMemoryState`, absent when unset) ↔ ours `null`;
 *   `stability`/`difficulty` (proto `float`) ↔ ours `number | null` (null → 0);
 * - `customData` (proto `optional string` on each state; the reference puts the card's stored
 *   data on the states) has no field in our `CardState`: we emit it from the card's `cd` and drop
 *   it on the way back (per-button custom data travels in the separate `customData` argument).
 */
import type {
  CardState,
  FsrsMemoryState,
  LearnState,
  NormalState,
  ReviewState,
  SchedulingStates,
} from "../../../ipc/bindings";

const KEYS = ["current", "again", "hard", "good", "easy"] as const;

type Json = Record<string, unknown>;

// ───────────────────────────── ours → proto JSON ─────────────────────────────

function memoryOut(m: FsrsMemoryState | null): Json {
  return m ? { memoryState: { stability: m.stability ?? 0, difficulty: m.difficulty ?? 0 } } : {};
}

const learnOut = (l: LearnState): Json => ({
  remainingSteps: l.remainingSteps,
  scheduledSecs: l.scheduledSecs,
  elapsedSecs: l.elapsedSecs,
  ...memoryOut(l.memoryState),
});

const reviewOut = (r: ReviewState): Json => ({
  scheduledDays: r.scheduledDays,
  elapsedDays: r.elapsedDays,
  easeFactor: r.easeFactor ?? 0,
  lapses: r.lapses,
  leeched: r.leeched,
  ...memoryOut(r.memoryState),
});

function normalOut(n: NormalState): Json {
  if (n.new) return { new: { position: n.new.position } };
  if (n.learning) return { learning: learnOut(n.learning) };
  if (n.review) return { review: reviewOut(n.review) };
  // Proto field order: review = 1, learning = 2.
  return {
    relearning: {
      review: reviewOut(n.relearning.review),
      learning: learnOut(n.relearning.learning),
    },
  };
}

function stateOut(s: CardState, customData: string | null): Json {
  const kind: Json = s.normal
    ? { normal: normalOut(s.normal) }
    : s.filtered.preview
      ? {
          filtered: {
            preview: {
              scheduledSecs: s.filtered.preview.scheduledSecs,
              finished: s.filtered.preview.finished,
            },
          },
        }
      : {
          filtered: {
            rescheduling: { originalState: normalOut(s.filtered.rescheduling.originalState) },
          },
        };
  return customData ? { ...kind, customData } : kind;
}

/** The reference's script view of `states`; the card's `cd` rides on every state. */
export function toProtoJson(states: SchedulingStates, cd: string | null | undefined): Json {
  const out: Json = {};
  for (const k of KEYS) out[k] = stateOut(states[k], cd ?? null);
  return out;
}

// ───────────────────────────── proto JSON → ours ─────────────────────────────

class Bad extends Error {}

const obj = (v: unknown): Json => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Bad();
  return v as Json;
};
const only = (o: Json, keys: readonly string[]) => {
  if (Object.keys(o).some((k) => !keys.includes(k))) throw new Bad();
};
/** A proto scalar: absent means the default. Type checks happen in `validateStates`. */
const num = (v: unknown): unknown => (v === undefined ? 0 : v);
const bool = (v: unknown): unknown => (v === undefined ? false : v);
const oneof = (o: Json, keys: readonly string[]): string => {
  const set = keys.filter((k) => o[k] !== undefined && o[k] !== null);
  const [first] = set;
  if (set.length !== 1 || first === undefined) throw new Bad();
  return first;
};

function memoryIn(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  const m = obj(v);
  only(m, ["stability", "difficulty"]);
  return { stability: num(m["stability"]), difficulty: num(m["difficulty"]) };
}

function learnIn(v: unknown): unknown {
  const l = obj(v);
  only(l, ["remainingSteps", "scheduledSecs", "elapsedSecs", "memoryState"]);
  return {
    remainingSteps: num(l["remainingSteps"]),
    scheduledSecs: num(l["scheduledSecs"]),
    elapsedSecs: num(l["elapsedSecs"]),
    memoryState: memoryIn(l["memoryState"]),
  };
}

function reviewIn(v: unknown): unknown {
  const r = obj(v);
  only(r, ["scheduledDays", "elapsedDays", "easeFactor", "lapses", "leeched", "memoryState"]);
  return {
    scheduledDays: num(r["scheduledDays"]),
    elapsedDays: num(r["elapsedDays"]),
    easeFactor: num(r["easeFactor"]),
    lapses: num(r["lapses"]),
    leeched: bool(r["leeched"]),
    memoryState: memoryIn(r["memoryState"]),
  };
}

function normalIn(v: unknown): unknown {
  const n = obj(v);
  const kinds = ["new", "learning", "review", "relearning"];
  only(n, kinds);
  switch (oneof(n, kinds)) {
    case "new": {
      const p = obj(n["new"]);
      only(p, ["position"]);
      return { new: { position: num(p["position"]) } };
    }
    case "learning":
      return { learning: learnIn(n["learning"]) };
    case "review":
      return { review: reviewIn(n["review"]) };
    default: {
      const r = obj(n["relearning"]);
      only(r, ["review", "learning"]);
      return { relearning: { learning: learnIn(r["learning"]), review: reviewIn(r["review"]) } };
    }
  }
}

function stateIn(v: unknown): unknown {
  const s = obj(v);
  only(s, ["normal", "filtered", "customData"]);
  if (oneof(s, ["normal", "filtered"]) === "normal") return { normal: normalIn(s["normal"]) };
  const f = obj(s["filtered"]);
  only(f, ["preview", "rescheduling"]);
  if (oneof(f, ["preview", "rescheduling"]) === "preview") {
    const p = obj(f["preview"]);
    only(p, ["scheduledSecs", "finished"]);
    return {
      filtered: {
        preview: { scheduledSecs: num(p["scheduledSecs"]), finished: bool(p["finished"]) },
      },
    };
  }
  const r = obj(f["rescheduling"]);
  only(r, ["originalState"]);
  return { filtered: { rescheduling: { originalState: normalIn(r["originalState"]) } } };
}

/**
 * Converts the script's (possibly edited) proto JSON back to our shape, or `null` when it isn't
 * valid proto JSON for `SchedulingStates`. Field types are checked afterwards by `validateStates`.
 */
export function fromProtoJson(v: unknown, original: SchedulingStates): unknown {
  try {
    const s = obj(v);
    only(s, KEYS);
    const out: Json = {};
    for (const k of KEYS) out[k] = stateIn(s[k]);
    // `current` must be untouched (the core rejects a mismatch). Compare in proto JSON, where
    // null and 0 coincide, and hand back the original object so nothing is lost in translation.
    const canonical = stateOut(stateIn(s["current"]) as CardState, null);
    if (JSON.stringify(canonical) !== JSON.stringify(stateOut(original.current, null))) return null;
    out["current"] = original.current;
    return out;
  } catch (e) {
    if (e instanceof Bad) return null;
    throw e;
  }
}
