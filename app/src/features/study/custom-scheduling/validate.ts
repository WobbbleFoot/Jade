/**
 * Shape checks for what a custom scheduling script hands back (P14.02b).
 *
 * The script is untrusted: it can return anything. We only accept a `SchedulingStates` object
 * whose every field has exactly the shape the core produced, plus a small per-button
 * `customData` object that passes the same rules as the core's `validate_custom_data`. Anything
 * else makes the caller fall back to the original states. The core re-validates on answer.
 */
import type {
  CardState,
  FsrsMemoryState,
  LearnState,
  NormalState,
  Rating,
  ReviewState,
  SchedulingStates,
} from "../../../ipc/bindings";

export const RATINGS: readonly Rating[] = ["again", "hard", "good", "easy"];
const STATE_KEYS = ["current", ...RATINGS] as const;

/** Per-button custom data as the script sees it (the reference's `customData.again` etc.). */
export type CustomDataStates = Record<Rating, Record<string, unknown>>;

/** Serialised custom data per button, ready for `CardAnswer.customData`. */
export type PackedCustomData = Record<Rating, string>;

/** Field names we read from untrusted objects (declared, so dot access type-checks). */
type Known =
  | "stability"
  | "difficulty"
  | "remainingSteps"
  | "scheduledSecs"
  | "elapsedSecs"
  | "memoryState"
  | "scheduledDays"
  | "elapsedDays"
  | "easeFactor"
  | "lapses"
  | "leeched"
  | "new"
  | "position"
  | "learning"
  | "review"
  | "relearning"
  | "normal"
  | "filtered"
  | "preview"
  | "finished"
  | "rescheduling"
  | "originalState"
  | "current";
type Obj = Partial<Record<Known, unknown>> & Partial<Record<string, unknown>>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** A number core's `f32` can hold. */
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(Math.fround(v));
/** Every whole number in the states is a `u32` in core, which refuses the answer otherwise. */
const isU32 = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff;
const exactKeys = (o: Obj, keys: readonly string[]) => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => own.includes(k));
};
const oneOf = (o: Obj, keys: readonly string[]): string | null => {
  const own = Object.keys(o);
  return own.length === 1 && own[0] !== undefined && keys.includes(own[0]) ? own[0] : null;
};

function memory(v: unknown): v is FsrsMemoryState | null {
  if (v === null) return true;
  if (!isObj(v) || !exactKeys(v, ["stability", "difficulty"])) return false;
  return isNum(v.stability) && isNum(v.difficulty);
}

function learn(v: unknown): v is LearnState {
  return (
    isObj(v) &&
    exactKeys(v, ["remainingSteps", "scheduledSecs", "elapsedSecs", "memoryState"]) &&
    isU32(v.remainingSteps) &&
    isU32(v.scheduledSecs) &&
    isU32(v.elapsedSecs) &&
    memory(v.memoryState)
  );
}

function review(v: unknown): v is ReviewState {
  return (
    isObj(v) &&
    exactKeys(v, [
      "scheduledDays",
      "elapsedDays",
      "easeFactor",
      "lapses",
      "leeched",
      "memoryState",
    ]) &&
    isU32(v.scheduledDays) &&
    isU32(v.elapsedDays) &&
    isNum(v.easeFactor) &&
    isU32(v.lapses) &&
    typeof v.leeched === "boolean" &&
    memory(v.memoryState)
  );
}

function normal(v: unknown): v is NormalState {
  if (!isObj(v)) return false;
  switch (oneOf(v, ["new", "learning", "review", "relearning"])) {
    case "new":
      return isObj(v.new) && exactKeys(v.new, ["position"]) && isU32(v.new.position);
    case "learning":
      return learn(v.learning);
    case "review":
      return review(v.review);
    case "relearning":
      return (
        isObj(v.relearning) &&
        exactKeys(v.relearning, ["learning", "review"]) &&
        learn(v.relearning.learning) &&
        review(v.relearning.review)
      );
    default:
      return false;
  }
}

export function isCardState(v: unknown): v is CardState {
  if (!isObj(v)) return false;
  switch (oneOf(v, ["normal", "filtered"])) {
    case "normal":
      return normal(v.normal);
    case "filtered": {
      const f = v.filtered;
      if (!isObj(f)) return false;
      switch (oneOf(f, ["preview", "rescheduling"])) {
        case "preview":
          return (
            isObj(f.preview) &&
            exactKeys(f.preview, ["scheduledSecs", "finished"]) &&
            isU32(f.preview.scheduledSecs) &&
            typeof f.preview.finished === "boolean"
          );
        case "rescheduling":
          return (
            isObj(f.rescheduling) &&
            exactKeys(f.rescheduling, ["originalState"]) &&
            normal(f.rescheduling.originalState)
          );
        default:
          return false;
      }
    }
    default:
      return false;
  }
}

const FAMILIES = ["normal", "filtered"] as const;

/**
 * Accepts the script's states when every button is a valid `CardState` of the family it had (core
 * refuses a preview answer for a card in a normal deck) and `current` is unchanged (the core
 * rejects an answer whose current state doesn't match the card).
 */
export function validateStates(v: unknown, original: SchedulingStates): SchedulingStates | null {
  if (!isObj(v) || !exactKeys(v, STATE_KEYS)) return null;
  if (!STATE_KEYS.every((k) => isCardState(v[k]))) return null;
  const states = v as SchedulingStates;
  if (!STATE_KEYS.every((k) => oneOf(states[k], FAMILIES) === oneOf(original[k], FAMILIES)))
    return null;
  if (JSON.stringify(v.current) !== JSON.stringify(original.current)) return null;
  return states;
}

/** The reference's `validate_custom_data`, applied before we bother the core. */
export function packCustomDataValue(v: unknown): string | null {
  if (!isObj(v)) return null;
  const keys = Object.keys(v);
  if (keys.length === 0) return "";
  const encoder = new TextEncoder();
  if (keys.some((k) => encoder.encode(k).length > 8)) return null;
  let json: string;
  try {
    json = JSON.stringify(v);
  } catch {
    return null;
  }
  // The core counts bytes of the stored string.
  return encoder.encode(json).length > 100 ? null : json;
}

export function packCustomData(v: unknown): PackedCustomData | null {
  if (!isObj(v)) return null;
  const out: Partial<PackedCustomData> = {};
  for (const r of RATINGS) {
    const packed = packCustomDataValue(v[r]);
    if (packed === null) return null;
    out[r] = packed;
  }
  return out as PackedCustomData;
}

/** Every button starts from the card's stored `cd` (the reference unpacks it per state). */
export function unpackCustomData(cd: string | null | undefined): CustomDataStates {
  let base: Record<string, unknown> = {};
  if (cd) {
    try {
      const parsed: unknown = JSON.parse(cd);
      if (isObj(parsed)) base = parsed;
    } catch {
      // Invalid stored data reads as empty, like the core.
    }
  }
  return {
    again: { ...base },
    hard: { ...base },
    good: { ...base },
    easy: { ...base },
  };
}
