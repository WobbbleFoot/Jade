/**
 * Which statistics Card Detail shows under the right/wrong tally, and in what order (plan §8.4,
 * §9). The saved list is `insights.cardStatRows`; P18.07 reads it from settings and passes the
 * result of `normalizeCardStatRows` as the `cardStatRows` prop.
 */

export type CardStatRowId = "lastReviewed" | "fsrsState" | "rightStreak" | "lapses" | "avgTime";

export interface CardStatRow {
  id: CardStatRowId;
  visible: boolean;
}

/** The §9 defaults: order and visibility. */
export const DEFAULT_CARD_STAT_ROWS: readonly CardStatRow[] = [
  { id: "lastReviewed", visible: true },
  { id: "fsrsState", visible: true },
  { id: "rightStreak", visible: true },
  { id: "lapses", visible: true },
  { id: "avgTime", visible: false },
];

const KNOWN = new Map(DEFAULT_CARD_STAT_ROWS.map((row) => [row.id, row]));

/**
 * Cleans a saved list: unknown ids and repeats are dropped, a non-boolean `visible` takes the
 * default, and ids the list lacks are appended with their default visibility. Anything that is
 * not a list gives the defaults.
 */
export function normalizeCardStatRows(stored: unknown): CardStatRow[] {
  const seen = new Set<CardStatRowId>();
  const rows: CardStatRow[] = [];
  if (Array.isArray(stored)) {
    for (const item of stored as unknown[]) {
      const entry = (typeof item === "object" ? item : null) as Partial<
        Record<"id" | "visible", unknown>
      > | null;
      const known =
        typeof entry?.id === "string" ? KNOWN.get(entry.id as CardStatRowId) : undefined;
      if (!known || seen.has(known.id)) continue;
      seen.add(known.id);
      rows.push({
        id: known.id,
        visible: typeof entry?.visible === "boolean" ? entry.visible : known.visible,
      });
    }
  }
  for (const row of DEFAULT_CARD_STAT_ROWS) if (!seen.has(row.id)) rows.push({ ...row });
  return rows;
}
