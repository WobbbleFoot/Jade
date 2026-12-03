/**
 * Pure helpers for the deck overview and completion screens (P11.02). No scheduling: counts,
 * learning waits and the next study day all come from core (`study_deck_tree`,
 * `study_congrats_info`, `stats_graphs`); this only reshapes and formats them.
 */
import type { CongratsInfo, DayCount, Deck, DeckTreeNodeWithCounts } from "../../ipc/bindings";

/** The node for `deckId` anywhere under the (virtual) root, with its full "A::B" name. */
export function findDeck(
  root: DeckTreeNodeWithCounts,
  deckId: number,
): { node: DeckTreeNodeWithCounts; fullName: string } | null {
  const walk = (
    list: readonly DeckTreeNodeWithCounts[],
    prefix: string,
  ): { node: DeckTreeNodeWithCounts; fullName: string } | null => {
    for (const node of list) {
      const fullName = prefix ? `${prefix}::${node.name}` : node.name;
      if (node.deckId === deckId) return { node, fullName };
      const hit = walk(node.children, fullName);
      if (hit) return hit;
    }
    return null;
  };
  return walk(root.children, "");
}

/** The stats search for a deck and its subdecks (quotes and backslashes escaped). */
export function deckSearch(fullName: string): string {
  return `deck:"${fullName.replace(/[\\"]/g, "\\$&")}"`;
}

/** Cards due today anywhere in the deck (the three counts core reports). */
export function isDone(node: DeckTreeNodeWithCounts): boolean {
  return node.newCount + node.learnCount + node.reviewCount === 0;
}

/**
 * No cards at all in the deck or its subdecks, in any queue (core's `totalCards`). Not the same
 * as "done": a deck can have cards and nothing due.
 */
export function isEmptyDeck(node: DeckTreeNodeWithCounts): boolean {
  return node.totalCards === 0;
}

/** The next `days` days of the forecast as a dense array (missing days are 0). */
export function comingUp(futureDue: readonly DayCount[], days = 7): number[] {
  const out = Array.from({ length: days }, () => 0);
  for (const d of futureDue) {
    if (d.day >= 0 && d.day < days) out[d.day] = (out[d.day] ?? 0) + d.count;
  }
  return out;
}

/** Description text of a normal deck (filtered decks have none). */
export function descriptionOf(deck: Deck | null): { text: string; markdown: boolean } | null {
  const normal = deck?.kind.normal;
  if (!normal || normal.description.trim() === "") return null;
  return { text: normal.description, markdown: normal.markdownDescription };
}

export interface Wait {
  unit: "seconds" | "minutes" | "hours";
  value: number;
}

/** A wait in the coarsest sensible unit (display rounding only). */
export function waitOf(secs: number): Wait {
  const s = Math.max(0, Math.ceil(secs));
  if (s < 60) return { unit: "seconds", value: s };
  if (s < 3600) return { unit: "minutes", value: Math.ceil(s / 60) };
  return { unit: "hours", value: Math.round(s / 360) / 10 };
}

/** What the completion screen should say, derived only from core's `CongratsInfo`. */
export interface CompletionView {
  /** Learning cards are waiting for their step to elapse. */
  learningWait: { cards: number; secs: number } | null;
  /** Reviews exist but today's limit stopped them. */
  reviewsLimited: boolean;
  newLimited: boolean;
  buried: boolean;
  filtered: boolean;
  nextDayAt: number;
}

export function completionView(info: CongratsInfo): CompletionView {
  return {
    learningWait:
      info.learnRemaining > 0
        ? { cards: info.learnRemaining, secs: info.secsUntilNextLearn }
        : null,
    reviewsLimited: info.reviewRemaining,
    newLimited: info.newRemaining,
    buried: info.haveSchedBuried || info.haveUserBuried,
    filtered: info.isFilteredDeck,
    nextDayAt: info.nextDayAt,
  };
}

/** Seconds left on a countdown that started at `secs` and `elapsedMs` ago (never negative). */
export function remaining(secs: number, elapsedMs: number): number {
  return Math.max(0, secs - Math.floor(elapsedMs / 1000));
}

/** "today" / "tomorrow" / "later" for the start of the next study day, in the user's calendar. */
export function dayWord(now: Date, at: Date): "today" | "tomorrow" | "later" {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(at) - start(now)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : "later";
}

/**
 * The scheduler's day for a moment: the day starts at the rollover hour (Anki's "next day starts
 * at", 4 am by default), so between midnight and then it is still yesterday. Coming up's days
 * (core's `futureDue`) count from it.
 */
export function schedulerDay(now: Date, rolloverHour: number): Date {
  const shifted = new Date(now.getTime() - rolloverHour * 3_600_000);
  return new Date(shifted.getFullYear(), shifted.getMonth(), shifted.getDate());
}
