/**
 * Answer-button interval labels (DESIGN_SYSTEM §5.3), matching the reference
 * `answer_button_time_collapsible` (rslib scheduler/timespan.rs):
 *   - the natural unit is s < 60 s ≤ m < 1 h ≤ h < 1 d ≤ d < 1 month (30.417 d) ≤ mo < 1 y ≤ y;
 *   - seconds and days are rounded to whole numbers, other units to one decimal;
 *   - intervals below the learn-ahead limit ("collapse time") get a `<` prefix (`<1m`, `<10m`);
 *   - 0 seconds means the card leaves the queue ("End", e.g. filtered-deck preview).
 * Unit suffixes are i18n strings (STUDY_STRINGS.units).
 * `formatAnswerIntervalLong` spells the same value out in words ("in 1 day", "in under 10 min").
 */
import { STUDY_STRINGS } from "./strings";

/** Default learn-ahead limit (collapseTime = 20 min). */
export const DEFAULT_COLLAPSE_SECS = 1200;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30.417 * DAY;
const YEAR = 365 * DAY;

type Unit = keyof typeof STUDY_STRINGS.units;

function naturalUnit(secs: number): [Unit, number] {
  if (secs < MINUTE) return ["seconds", 1];
  if (secs < HOUR) return ["minutes", MINUTE];
  if (secs < DAY) return ["hours", HOUR];
  if (secs < MONTH) return ["days", DAY];
  if (secs < YEAR) return ["months", MONTH];
  return ["years", YEAR];
}

/** The natural unit and its rounded amount: seconds and days whole, other units one decimal. */
function roundedInterval(secs: number): [Unit, number] {
  const [unit, size] = naturalUnit(secs);
  const raw = secs / size;
  const amount =
    unit === "seconds" || unit === "days" ? Math.round(raw) : Math.round(raw * 10) / 10;
  return [unit, amount];
}

export function formatAnswerInterval(secs: number, collapseSecs = DEFAULT_COLLAPSE_SECS): string {
  if (secs <= 0) return STUDY_STRINGS.end;
  const [unit, amount] = roundedInterval(secs);
  const label = STUDY_STRINGS.units[unit](amount);
  return secs < collapseSecs ? `<${label}` : label;
}

/** The same interval in plain words: "in 1 hour", "in 4 days", "in under 10 min" (or End). */
export function formatAnswerIntervalLong(
  secs: number,
  collapseSecs = DEFAULT_COLLAPSE_SECS,
): string {
  if (secs <= 0) return STUDY_STRINGS.end;
  const [unit, amount] = roundedInterval(secs);
  const label = STUDY_STRINGS.unitsLong[unit](amount);
  return secs < collapseSecs
    ? STUDY_STRINGS.interval.inUnder(label)
    : STUDY_STRINGS.interval.in(label);
}
