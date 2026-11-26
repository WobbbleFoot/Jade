/**
 * Insights component wording (P18.04, plan §8.6). English defaults until i18n lands (P15.05); the
 * screens pass their own `messages` (from the STRINGS module). Keep the keys stable. Plain,
 * neutral copy: no exclamation marks, no gamified phrasing.
 */
export type TileState = "right" | "wrong" | "unseen";
export type TileInactive = "suspended" | "buried";

export interface InsightsMessages {
  /** Tile state names (accessible name prefix). */
  stateRight: string;
  stateWrong: string;
  stateUnseen: string;
  /** `{n}` is replaced by the count. */
  rightCount: string;
  wrongCount: string;
  suspended: string;
  /** Tooltips on inactive tiles. */
  suspendedTip: string;
  buriedTip: string;
  buried: string;
  /** Name of a tile whose data has not arrived yet. */
  loading: string;
  /** Delta badge: spoken and shown direction words. */
  deltaBetter: string;
  deltaWorse: string;
  deltaSame: string;
  /** Delta badge when there is no previous value to compare with. */
  deltaNone: string;
}

export const INSIGHTS_MESSAGES: InsightsMessages = {
  stateRight: "Right last time",
  stateWrong: "Wrong last time",
  stateUnseen: "Not answered",
  rightCount: "right {n}",
  wrongCount: "wrong {n}",
  suspended: "suspended",
  suspendedTip: "Suspended",
  buriedTip: "Buried",
  buried: "buried",
  loading: "Loading",
  deltaBetter: "better than the previous period",
  deltaWorse: "worse than the previous period",
  deltaSame: "unchanged from the previous period",
  deltaNone: "no previous period",
};

export function insightsMessages(overrides?: Partial<InsightsMessages>): InsightsMessages {
  return { ...INSIGHTS_MESSAGES, ...overrides };
}

const fill = (template: string, n: number): string => template.replace("{n}", String(n));

/**
 * The accessible name of a card-map tile (plan §8.3): "{state}, right {N}, wrong {M}", plus
 * ", suspended" or ", buried" when the card is inactive.
 */
export function tileName(
  state: TileState,
  right: number,
  wrong: number,
  inactive: TileInactive | null | undefined,
  messages: InsightsMessages = INSIGHTS_MESSAGES,
): string {
  const stateText =
    state === "right"
      ? messages.stateRight
      : state === "wrong"
        ? messages.stateWrong
        : messages.stateUnseen;
  const parts = [stateText, fill(messages.rightCount, right), fill(messages.wrongCount, wrong)];
  if (inactive === "suspended") parts.push(messages.suspended);
  if (inactive === "buried") parts.push(messages.buried);
  return parts.join(", ");
}
