/**
 * Pure helpers for the deck options screen (P11.11). These only parse and format what the user
 * types; they do no scheduling. Preset values, defaults and limits all come from the backend.
 */
import type { Deck, DeckConfig, DeckConfigInner, NormalDeck } from "../../ipc/bindings";
import { westernNumber } from "../../i18n/numbers";

const UNIT_MINUTES: Readonly<Record<string, number>> = { s: 1 / 60, m: 1, h: 60, d: 1440 };

export type StepsParse = { ok: true; minutes: number[] } | { ok: false; bad: string };

/**
 * Parses learning steps as typed ("1m 10m 1h 1d", bare numbers = minutes, as in the reference
 * deck options). Zero, negative and malformed entries are rejected.
 */
export function parseSteps(text: string): StepsParse {
  const minutes: number[] = [];
  for (const token of text
    .trim()
    .split(/\s+/)
    .filter((t) => t !== "")) {
    const m = /^(\d+(?:\.\d+)?)([smhd]?)$/i.exec(westernNumber(token));
    const value = m ? Number(m[1]) * (UNIT_MINUTES[(m[2] ?? "").toLowerCase() || "m"] ?? 1) : NaN;
    if (!Number.isFinite(value) || value <= 0) return { ok: false, bad: token };
    minutes.push(value);
  }
  return { ok: true, minutes };
}

/** One step as the shortest exact unit ("90s" → "1.5m", 60 → "1h", 1440 → "1d"). */
export function formatStep(minutes: number): string {
  const fmt = (n: number) => String(Math.round(n * 100) / 100);
  if (minutes < 1) return `${fmt(minutes * 60)}s`;
  if (minutes >= 1440 && minutes % 1440 === 0) return `${fmt(minutes / 1440)}d`;
  if (minutes >= 60 && minutes % 60 === 0) return `${fmt(minutes / 60)}h`;
  return `${fmt(minutes)}m`;
}

export function formatSteps(steps: readonly (number | null)[]): string {
  return steps
    .filter((s): s is number => s !== null)
    .map(formatStep)
    .join(" ");
}

/** True if any step is at least as long as the graduating interval (the reference UI warns). */
export function stepExceedsGraduating(steps: readonly number[], graduatingDays: number): boolean {
  return steps.some((s) => s >= graduatingDays * 1440);
}

/** Structural equality of two presets' options (unsaved-changes guard). */
export function sameInner(a: DeckConfigInner, b: DeckConfigInner): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function normalOf(deck: Deck): NormalDeck | null {
  return "normal" in deck.kind ? deck.kind.normal : null;
}

export function withNormal(deck: Deck, patch: Partial<NormalDeck>): Deck {
  const normal = normalOf(deck);
  if (!normal) return deck;
  return { ...deck, kind: { normal: { ...normal, ...patch } } };
}

const DAY_LIMITS = ["newLimitToday", "reviewLimitToday"] as const;

/** `deck` has a today-only limit that holds on `day`. */
export function limitedOn(deck: Deck, day: number | null): boolean {
  const normal = normalOf(deck);
  return day !== null && DAY_LIMITS.some((k) => normal?.[k]?.today === day);
}

/**
 * The today-only limits of `limits` that hold on `from`, moved to the day `to`; limits of other
 * days are left out. With `saved`, so is a limit that `saved` has too: it stays on its day.
 */
export function moveDayLimits(
  limits: Partial<NormalDeck> | null,
  from: number,
  to: number,
  saved: NormalDeck | null = null,
): Partial<NormalDeck> {
  const moved: Partial<NormalDeck> = {};
  for (const k of DAY_LIMITS) {
    const limit = limits?.[k];
    if (limit?.today !== from) continue;
    if (saved?.[k]?.today === from && saved[k].limit === limit.limit) continue;
    moved[k] = { ...limit, today: to };
  }
  return moved;
}

/** Normal decks strictly below `deck` (by `A::B` name). */
export function subdecksOf(deck: Deck, all: readonly Deck[]): Deck[] {
  const prefix = `${deck.name}::`;
  return all.filter((d) => d.name.startsWith(prefix) && normalOf(d) !== null);
}

/** A name not used by any preset: "Copy of X", "Copy of X 2", … */
export function uniquePresetName(base: string, presets: readonly DeckConfig[]): string {
  const used = new Set(presets.map((p) => p.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const name = `${base} ${String(i)}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** Core caps the custom scheduling script at 100 KiB of UTF-8 (`custom.rs`); the UI mirrors it. */
export const SCRIPT_LIMIT_BYTES = 100 * 1024;

/** The cap as the text shows it, a pre-formatted string so the digits stay Western (A-I18N-DIGITS). */
export const SCRIPT_LIMIT_KB = String(SCRIPT_LIMIT_BYTES / 1024);

const encoder = new TextEncoder();

/** UTF-8 size of the script, the unit core checks. */
export function scriptBytes(text: string): number {
  return encoder.encode(text).length;
}

/** Size as "KB" with one decimal and Western digits in every language (A-I18N-DIGITS). */
export function scriptKb(bytes: number): string {
  return (Math.floor((bytes / 1024) * 10) / 10).toFixed(1);
}

/** The counter shows from 80% of the cap; `over` blocks Save. */
export function scriptUsage(text: string): { bytes: number; show: boolean; over: boolean } {
  const bytes = scriptBytes(text);
  return { bytes, show: bytes >= SCRIPT_LIMIT_BYTES * 0.8, over: bytes > SCRIPT_LIMIT_BYTES };
}
