/**
 * Display formatting for Card Info (P11.18). Every figure comes from `stats_card`; these helpers
 * only change units and wording (no scheduling, no FSRS maths).
 */
import { t } from "../../i18n/ns/cardInfo";
import { formatLocale } from "../../i18n/numbers";
import type { RevlogEntry } from "../../ipc/bindings";

const DAY_SECS = 86_400;

/** A revlog interval (positive = days, negative = seconds) in days, for the chart. */
export function intervalInDays(interval: number): number {
  return interval >= 0 ? interval : -interval / DAY_SECS;
}

/** "45 s", "10 min", "3 h", "21 d", "2.3 mo", "1.4 y". */
export function formatSpan(seconds: number): string {
  const s = Math.abs(seconds);
  const round1 = (n: number) => (Math.round(n * 10) / 10).toString();
  if (s < 60) return t("cardInfo.span.s", { n: Math.round(s) });
  if (s < 3600) return t("cardInfo.span.min", { n: Math.round(s / 60) });
  if (s < DAY_SECS) return t("cardInfo.span.h", { n: Math.round(s / 3600) });
  const days = s / DAY_SECS;
  if (days < 30) return t("cardInfo.span.d", { n: Math.round(days) });
  if (days < 365) return t("cardInfo.span.mo", { n: round1(days / 30) });
  return t("cardInfo.span.y", { n: round1(days / 365) });
}

/** A revlog interval in words. 0 (manual reset) shows as "—". */
export function formatRevlogInterval(interval: number): string {
  if (interval === 0) return "—";
  return formatSpan(interval > 0 ? interval * DAY_SECS : -interval);
}

/** Answer time: "6.2 s", "1 min 5 s". */
export function formatDuration(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return t("cardInfo.span.s", { n: (Math.round(s * 10) / 10).toString() });
  const min = Math.floor(s / 60);
  const rest = Math.round(s - min * 60);
  return rest ? t("cardInfo.span.minSec", { min, s: rest }) : t("cardInfo.span.min", { n: min });
}

/** Percentage with no decimals: 0.934 → "93%". */
export function formatPercent(fraction: number, locale?: string): string {
  return new Intl.NumberFormat(formatLocale(locale), {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(fraction);
}

/** SM-2 ease permille → "250%". */
export function formatEase(permille: number, locale?: string): string {
  return formatPercent(permille / 1000, locale);
}

/**
 * FSRS difficulty (1–10) as the 0–100 % figure the reference app's Card Info shows: a linear relabelling of
 * the backend value, like converting units.
 */
export function formatDifficulty(difficulty: number, locale?: string): string {
  return formatPercent((difficulty - 1) / 9, locale);
}

/** Difficulty (1-10) in three plain bands: the same linear 0-100 % figure, split in thirds. */
export function difficultyLevel(difficulty: number): "easy" | "medium" | "hard" {
  const fraction = (difficulty - 1) / 9;
  return fraction < 1 / 3 ? "easy" : fraction < 2 / 3 ? "medium" : "hard";
}

/** SM-2 ease permille in three plain bands: under 220 % hard, 280 % and up easy, so the 250 % start is medium. */
export function easeLevel(permille: number): "easy" | "medium" | "hard" {
  return permille < 2200 ? "hard" : permille < 2800 ? "medium" : "easy";
}

/** Revlog `easeFactor` under FSRS is difficulty scaled to 100–1100 (0–100 %). */
export function formatRevlogEase(entry: RevlogEntry, fsrs: boolean, locale?: string): string {
  if (entry.easeFactor === 0) return "—";
  return fsrs
    ? formatPercent((entry.easeFactor - 100) / 1000, locale)
    : formatEase(entry.easeFactor, locale);
}

/** An imported due day can be one that no calendar has; formatting it would throw. */
const isDate = (secs: number) => !Number.isNaN(new Date(secs * 1000).getTime());

export function formatDate(secs: number, locale?: string): string {
  if (!isDate(secs)) return "—";
  return new Intl.DateTimeFormat(formatLocale(locale), { dateStyle: "medium" }).format(
    new Date(secs * 1000),
  );
}

/** Compact date for chart axes: "Jul 6" this year, "Jul 22" (month + 2-digit year) otherwise. */
export function formatShortDate(secs: number, locale?: string, now: Date = new Date()): string {
  if (!isDate(secs)) return "—";
  const date = new Date(secs * 1000);
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(
    formatLocale(locale),
    sameYear ? { month: "short", day: "numeric" } : { month: "short", year: "2-digit" },
  ).format(date);
}

export function formatDateTime(secs: number, locale?: string): string {
  if (!isDate(secs)) return "—";
  return new Intl.DateTimeFormat(formatLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(secs * 1000));
}
