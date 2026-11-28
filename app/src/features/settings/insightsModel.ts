/**
 * Insights preferences (prompts/phase-18-insights.md §9, D11): three config keys, saved through
 * `configSetJson` (an undoable op, so undo history stays intact). Pure helpers, unit-tested.
 * Kept free of messages so Insights screens can import the hook without pulling in Settings.
 */

export const INSIGHTS_KEYS = {
  mapTheme: "insights.mapTheme",
  cardStatRows: "insights.cardStatRows",
  showDeckStreak: "insights.showDeckStreak",
} as const;

export type MapTheme = "lastAnswer" | "ratio";
export const MAP_THEMES: readonly MapTheme[] = ["lastAnswer", "ratio"];

export const CARD_STAT_ROW_IDS = [
  "lastReviewed",
  "fsrsState",
  "rightStreak",
  "lapses",
  "avgTime",
] as const;
export type CardStatRowId = (typeof CARD_STAT_ROW_IDS)[number];

export interface CardStatRow {
  id: CardStatRowId;
  visible: boolean;
}

export interface InsightsSettings {
  mapTheme: MapTheme;
  cardStatRows: readonly CardStatRow[];
  showDeckStreak: boolean;
}

const DEFAULT_VISIBLE: Readonly<Record<CardStatRowId, boolean>> = {
  lastReviewed: true,
  fsrsState: true,
  rightStreak: true,
  lapses: true,
  avgTime: false,
};

export const DEFAULT_CARD_STAT_ROWS: readonly CardStatRow[] = CARD_STAT_ROW_IDS.map((id) => ({
  id,
  visible: DEFAULT_VISIBLE[id],
}));

export const DEFAULT_INSIGHTS_SETTINGS: InsightsSettings = {
  mapTheme: "lastAnswer",
  cardStatRows: DEFAULT_CARD_STAT_ROWS,
  showDeckStreak: false,
};

const isRowId = (v: unknown): v is CardStatRowId =>
  typeof v === "string" && (CARD_STAT_ROW_IDS as readonly string[]).includes(v);

export function normaliseMapTheme(v: unknown): MapTheme {
  return v === "ratio" || v === "lastAnswer" ? v : "lastAnswer";
}

export function normaliseShowDeckStreak(v: unknown): boolean {
  return v === true;
}

/**
 * Stored order is kept; unknown ids and repeats are dropped; ids that are missing are appended
 * with their default visibility. A row without a boolean `visible` takes its default.
 */
export function normaliseCardStatRows(v: unknown): CardStatRow[] {
  const out: CardStatRow[] = [];
  const seen = new Set<CardStatRowId>();
  if (Array.isArray(v)) {
    for (const item of v as unknown[]) {
      if (typeof item !== "object" || item === null) continue;
      const { id, visible } = item as { id?: unknown; visible?: unknown };
      if (!isRowId(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, visible: typeof visible === "boolean" ? visible : DEFAULT_VISIBLE[id] });
    }
  }
  for (const id of CARD_STAT_ROW_IDS) {
    if (!seen.has(id)) out.push({ id, visible: DEFAULT_VISIBLE[id] });
  }
  return out;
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
