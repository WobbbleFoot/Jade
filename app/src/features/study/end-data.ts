/**
 * What the end of a session shows (DESIGN_SYSTEM §5.3, AW-REF-c2), all from the core: this
 * sitting's summary since the mark taken when Study opened, the streak, the next card's time, and
 * Today's ring and due count read the way Today reads them. Each part is best-effort: a failed
 * read leaves it null, and its part of the screen is absent.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { CongratsInfo, commands, SessionSummary } from "../../ipc/bindings";
import { dueCount, type TodayData, todayRing } from "../home/model";
import { loadToday, todayKey } from "../home/warm";
import type { StudyScope } from "./scope";

export type StudyEndApi = Pick<
  typeof commands,
  | "studySessionMark"
  | "studySessionSummary"
  | "statsStudyStreak"
  | "studyCongratsInfo"
  | "studyDeckTree"
  | "statsGraphs"
  | "configGetJson"
>;

export interface EndData {
  summary: SessionSummary | null;
  /** Consecutive study days; 0 or null hides the sentence. */
  streak: number | null;
  /**
   * The streak on Today's last visit, when this session extended it (the number ticks once from
   * it, §5.3); null when the query client had no Today data, the old streak was 0 (a new streak
   * says "Day 1"), or the streak did not grow.
   */
  streakFrom: number | null;
  congrats: CongratsInfo | null;
  /** Today's ring now; null when Today would show none. */
  ring: { done: number; max: number } | null;
  /** Where the ring was on Today's last visit (0..1), when the query client still has it. */
  ringFrom: number | null;
  /**
   * Seconds until the session deck's next learning card, when core says one is waiting; 0 when it
   * is already due (core clamps it). Core has it per deck only, so a collection session has none.
   */
  nextLearnSecs: number | null;
  /** Cards still due today across the collection (Keep going's count). */
  due: number | null;
}

/** A command's data, or null for any failure (a core error or a thrown one). */
async function data<T>(
  run: () => Promise<{ status: "ok"; data: T } | { status: "error"; error: unknown }>,
): Promise<T | null> {
  try {
    const r = await run();
    return r.status === "ok" ? r.data : null;
  } catch {
    return null;
  }
}

/** The session's start in the collection's clock; null when it could not be read. */
export function markSession(api: Pick<StudyEndApi, "studySessionMark">): Promise<number | null> {
  return data(() => api.studySessionMark()).then((m) => m?.sinceMs ?? null);
}

export async function loadEnd(
  api: StudyEndApi,
  mark: Promise<number | null>,
  client: QueryClient | undefined,
  scope: StudyScope,
): Promise<EndData> {
  const key = todayKey(api);
  const before = client?.getQueryData<TodayData>(key);
  const [summary, congrats, today] = await Promise.all([
    mark.then((since) => (since === null ? null : data(() => api.studySessionSummary(since)))),
    // `null` is core's current deck, the deck a current-deck session studies (`session_deck`).
    data(() => api.studyCongratsInfo(null)),
    loadToday(api).catch(() => null),
  ]);
  // Today's next visit opens on these numbers (it refreshes behind them, SCREEN-DATA-WARM).
  if (today && client) client.setQueryData(key, today);
  const ring = today ? todayRing(today) : null;
  const from = before ? todayRing(before) : null;
  const streak = today ? today.streak : null;
  return {
    summary,
    nextLearnSecs:
      scope === "currentDeck" && congrats && congrats.learnRemaining > 0
        ? congrats.secsUntilNextLearn
        : null,
    // Read with Today's data (best effort there): absent when that read failed.
    streak,
    streakFrom:
      before && before.streak >= 1 && streak !== null && streak > before.streak
        ? before.streak
        : null,
    congrats,
    ring,
    ringFrom: ring && from ? from.done / from.max : null,
    due: today ? dueCount(today.tree) : null,
  };
}
