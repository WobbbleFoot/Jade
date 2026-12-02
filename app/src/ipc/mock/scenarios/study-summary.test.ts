import { buildMockHandlers } from "../install";
import {
  isStudySummaryCase,
  STUDY_SUMMARY_CASES,
  type StudySummaryCaseName,
  studySummaryHandlers,
  studySummaryScenario,
} from "./study-summary";

const NAMES = Object.keys(STUDY_SUMMARY_CASES) as StudySummaryCaseName[];

describe("study summary mock scenarios (CCR-STUDY-SUMMARY b)", () => {
  it("has the six named scenarios", () => {
    expect(NAMES).toEqual(["default", "missed-day", "day-one", "all-again", "empty", "long"]);
  });

  it.each(NAMES)("%s returns the shapes the bindings expect", (name) => {
    const h = studySummaryHandlers(name);
    const streak = h.statsStudyStreak() as { days: number };
    const mark = h.studySessionMark() as { sinceMs: number };
    const s = h.studySessionSummary({ sinceMs: mark.sinceMs }) as Record<string, number>;
    expect(Object.keys(streak)).toEqual(["days"]);
    expect(Object.keys(mark)).toEqual(["sinceMs"]);
    expect(Object.keys(s).sort()).toEqual(["answered", "cards", "remembered", "timeSecs"]);
    for (const v of [streak.days, mark.sinceMs, ...Object.values(s)]) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
    // Invariants the screen relies on.
    expect(s["cards"]).toBeLessThanOrEqual(s["answered"] ?? 0);
    expect(s["remembered"]).toBeLessThanOrEqual(s["answered"] ?? 0);
  });

  it("matches the plan's values", () => {
    const get = (n: StudySummaryCaseName) => STUDY_SUMMARY_CASES[n];
    expect(get("default")).toEqual({
      streakDays: 12,
      summary: { timeSecs: 372, answered: 7, cards: 6, remembered: 6 },
    });
    expect(get("missed-day")).toEqual({
      streakDays: 1,
      summary: get("default").summary,
    });
    expect(get("day-one").streakDays).toBe(1);
    expect(get("all-again")).toEqual({
      streakDays: 12,
      summary: { timeSecs: 48, answered: 4, cards: 4, remembered: 0 },
    });
    expect(get("empty").summary).toEqual({ timeSecs: 0, answered: 0, cards: 0, remembered: 0 });
    expect(get("long")).toEqual({
      streakDays: 1234,
      summary: { timeSecs: 7500, answered: 160, cards: 135, remembered: 140 },
    });
  });

  it("the default case equals the base handlers", () => {
    const { handlers } = buildMockHandlers("typical");
    const d = studySummaryHandlers("default");
    expect(handlers.statsStudyStreak()).toEqual(d.statsStudyStreak());
    expect(handlers.studySessionMark()).toEqual(d.studySessionMark());
    expect(handlers.studySessionSummary({ sinceMs: 0 })).toEqual(
      d.studySessionSummary({ sinceMs: 0 }),
    );
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("the scenario reads ?studySummary= and ignores unknown names", () => {
    expect(isStudySummaryCase("long")).toBe(true);
    expect(isStudySummaryCase("__proto__")).toBe(false);
    expect(isStudySummaryCase(null)).toBe(false);
    window.history.replaceState(null, "", "/?studySummary=long");
    const { store } = buildMockHandlers("typical");
    expect((studySummaryScenario(store).statsStudyStreak?.() as { days: number }).days).toBe(1234);
    window.history.replaceState(null, "", "/?studySummary=nope");
    expect(studySummaryScenario(store)).toEqual({});
  });
});
