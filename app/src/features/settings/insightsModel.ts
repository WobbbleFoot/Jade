/**
 * Insights preferences (prompts/phase-18-insights.md §9, D11): three config keys, saved through
 * `configSetJson` (an undoable op, so undo history stays intact). Pure helpers, unit-tested.
 * Kept free of messages so Insights screens can import the hook without pulling in Settings.
 */

import { INSIGHTS_ENABLED_KEY } from "../../app-frame/insights-enabled";
import {
  type CardStatRow,
  DEFAULT_CARD_STAT_ROWS,
  normalizeCardStatRows,
} from "../insights/card-stat-rows";

export const INSIGHTS_KEYS = {
  enabled: INSIGHTS_ENABLED_KEY,
  mapTheme: "insights.mapTheme",
  cardStatRows: "insights.cardStatRows",
  showDeckStreak: "insights.showDeckStreak",
} as const;

export { DEFAULT_CARD_STAT_ROWS };
export type { CardStatRow, CardStatRowId } from "../insights/card-stat-rows";
/** The one normaliser for the saved rows lives with the screen that shows them. */
export const normaliseCardStatRows = normalizeCardStatRows;

export type MapTheme = "lastAnswer" | "ratio";
export const MAP_THEMES: readonly MapTheme[] = ["lastAnswer", "ratio"];

export interface InsightsSettings {
  /** The feature switch: off by default (A-P18). */
  enabled: boolean;
  mapTheme: MapTheme;
  cardStatRows: readonly CardStatRow[];
  showDeckStreak: boolean;
}

export const DEFAULT_INSIGHTS_SETTINGS: InsightsSettings = {
  enabled: false,
  mapTheme: "lastAnswer",
  cardStatRows: DEFAULT_CARD_STAT_ROWS,
  showDeckStreak: false,
};

export function normaliseMapTheme(v: unknown): MapTheme {
  return v === "ratio" || v === "lastAnswer" ? v : "lastAnswer";
}

export function normaliseShowDeckStreak(v: unknown): boolean {
  return v === true;
}

/** Swaps the row at `index` with its neighbour; returns the same array when it cannot move. */
export function moveRow(
  rows: readonly CardStatRow[],
  index: number,
  direction: -1 | 1,
): readonly CardStatRow[] {
  const to = index + direction;
  const a = rows[index];
  const b = rows[to];
  if (!a || !b) return rows;
  const next = [...rows];
  next[index] = b;
  next[to] = a;
  return next;
}
