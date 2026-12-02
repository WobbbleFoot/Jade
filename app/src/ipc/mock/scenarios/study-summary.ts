/**
 * Named mock scenarios for the study-session summary (CCR-STUDY-SUMMARY b). Owner: queues-search.
 * Pick one in the browser with `?studySummary=<name>` (default when absent or unknown). The
 * default values also live in `../base.ts`; this file only adds the other named cases so the
 * Study end screen and the streak line can be checked against every shape.
 */
import type { MockCommandHandlers, SessionSummary } from "../../bindings";
import type { Scenario } from "./types";

export interface StudySummaryCase {
  streakDays: number;
  summary: SessionSummary;
}

/** Mark returned by every scenario (same value as the base default). */
export const SESSION_MARK_MS = 1_700_000_000_000;

export const STUDY_SUMMARY_CASES = {
  /** 7 answers on 6 cards (one repeat), 6 remembered, 372 s. */
  default: {
    streakDays: 12,
    summary: { timeSecs: 372, answered: 7, cards: 6, remembered: 6 },
  },
  /**
   * After a missed day: Day 1 of a new streak. Answering today makes the streak at least 1, so
   * core never returns 0 with answers in the session (STREAK-JOIN). Same line as "day-one".
   */
  "missed-day": {
    streakDays: 1,
    summary: { timeSecs: 372, answered: 7, cards: 6, remembered: 6 },
  },
  /** First study day ever. */
  "day-one": {
    streakDays: 1,
    summary: { timeSecs: 95, answered: 3, cards: 3, remembered: 2 },
  },
  /** Every answer was Again: nothing remembered. */
  "all-again": {
    streakDays: 12,
    summary: { timeSecs: 48, answered: 4, cards: 4, remembered: 0 },
  },
  /** Nothing answered this session and no streak. */
  empty: {
    streakDays: 0,
    summary: { timeSecs: 0, answered: 0, cards: 0, remembered: 0 },
  },
  /** A long session ("2 h 5 min") on a very long streak. */
  long: {
    streakDays: 1234,
    summary: { timeSecs: 7500, answered: 160, cards: 135, remembered: 140 },
  },
} as const satisfies Record<string, StudySummaryCase>;

export type StudySummaryCaseName = keyof typeof STUDY_SUMMARY_CASES;

export function isStudySummaryCase(name: string | null): name is StudySummaryCaseName {
  return name !== null && Object.hasOwn(STUDY_SUMMARY_CASES, name);
}

/** Handlers for one named case. */
export function studySummaryHandlers(
  name: StudySummaryCaseName,
): Pick<MockCommandHandlers, "statsStudyStreak" | "studySessionMark" | "studySessionSummary"> {
  const { streakDays, summary } = STUDY_SUMMARY_CASES[name];
  return {
    statsStudyStreak: () => ({ days: streakDays }),
    studySessionMark: () => ({ sinceMs: SESSION_MARK_MS }),
    studySessionSummary: () => ({ ...summary }),
  };
}

/** Scenario for the registry: reads `?studySummary=` from the page URL (no-op outside a page). */
export const studySummaryScenario: Scenario = () => {
  const search = typeof window === "undefined" ? "" : window.location.search;
  const name = new URLSearchParams(search).get("studySummary");
  return isStudySummaryCase(name) ? studySummaryHandlers(name) : {};
};
