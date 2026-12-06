/**
 * Gallery entries for the Statistics screen (P11.14). Registration in `dev-gallery/registry.ts`
 * and `section-ids.ts` is master-owned: add `...STATS_SECTIONS` there.
 */
import { commands, type GraphsData } from "../../ipc/bindings";
import type { GallerySection } from "../dev-gallery/layout";
import { type StatsApi, StatsScreen } from "./StatsScreen";

const now = () => new Date(2026, 10, 26);
const noise = (i: number, salt: number) => ((i * 9301 + salt * 49297) % 233280) / 233280;

/** Ten years of heavy daily study, huge counts, SM-2: worst case for axes and tables. */
function worstData(): GraphsData {
  const days = 3650;
  const reviews = Array.from({ length: days }, (_, i) => {
    const n = Math.round(noise(i, 1) * 900);
    return {
      day: -i,
      learn: Math.round(n * 0.1),
      relearn: Math.round(n * 0.05),
      young: Math.round(n * 0.35),
      mature: Math.round(n * 0.5),
      filtered: 0,
      learnMillis: n * 900,
      relearnMillis: n * 400,
      youngMillis: n * 3000,
      matureMillis: n * 5000,
      filteredMillis: 0,
    };
  });
  const bucket = (n: number, step: number) =>
    Array.from({ length: n }, (_, i) => ({
      start: i === n - 1 ? null : i * step,
      count: Math.round(noise(i, step) * 99_999),
    }));
  const cell = (p: number, f: number) => ({ passed: p, failed: f });
  const row = { young: cell(123_456, 9_876), mature: cell(987_654, 12_345) };
  return {
    today: {
      answerCount: 1834,
      answerMillis: 1834 * 7400,
      correctCount: 1610,
      matureCorrect: 1200,
      matureCount: 1300,
      learnCount: 210,
      reviewCount: 1500,
      relearnCount: 124,
      earlyReviewCount: 0,
    },
    futureDue: Array.from({ length: 3650 }, (_, i) => ({
      day: i,
      count: Math.round(noise(i, 4) * 2000),
    })),
    futureDueHasBacklog: true,
    reviews,
    cardCounts: {
      new: 123_456,
      learn: 4321,
      relearn: 987,
      young: 45_678,
      mature: 234_567,
      suspended: 12_345,
      buried: 678,
    },
    intervals: bucket(40, 90),
    eases: bucket(30, 10).map((b, i) => ({ ...b, start: b.start === null ? null : 130 + i * 10 })),
    difficulty: [],
    stability: [],
    retrievability: [],
    hours: Array.from({ length: 24 }, (_, hour) => {
      const total = Math.round(noise(hour, 9) * 99_999);
      return { hour, total, correct: Math.round(total * 0.9) };
    }),
    buttons: {
      learning: [12_345, 3_456, 98_765, 4_321],
      young: [23_456, 15_678, 210_987, 30_123],
      mature: [8_765, 10_987, 1_340_000, 25_432],
    },
    added: Array.from({ length: days }, (_, i) => ({
      day: -i,
      count: Math.round(noise(i, 5) * 300),
    })),
    trueRetention: {
      today: row,
      yesterday: row,
      week: row,
      month: row,
      year: row,
      allTime: row,
    },
    fsrs: false,
    rolloverHour: 4,
    todayDate: "2026-11-25",
  };
}

const worstApi: StatsApi = {
  statsGraphs: () => Promise.resolve({ status: "ok", data: worstData() }),
};
const failingApi: StatsApi = {
  statsGraphs: () =>
    Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
};
const emptyApi: StatsApi = {
  statsGraphs: async (s, d) => {
    const r = await commands.statsGraphs(s, d);
    if (r.status !== "ok") return r;
    const z = { new: 0, learn: 0, relearn: 0, young: 0, mature: 0, suspended: 0, buried: 0 };
    return { status: "ok", data: { ...r.data, reviews: [], cardCounts: z } };
  },
};

/**
 * The box paints the page colour, as the app window does (§2.1): the screen has no fill of its
 * own, and its tiles only read on the page.
 */
const frame = (node: React.ReactNode) => (
  <div className="flex w-full overflow-hidden rounded-lg border border-separator bg-window">
    {node}
  </div>
);

export const STATS_SECTIONS: GallerySection[] = [
  {
    id: "stats",
    title: "Statistics",
    group: "Frame",
    covers: [],
    render: () => frame(<StatsScreen now={now} />),
  },
  {
    id: "stats-worst",
    title: "Statistics — worst case (10 years, SM-2, all)",
    group: "Frame",
    covers: [],
    render: () => frame(<StatsScreen api={worstApi} defaultRange="all" now={now} />),
  },
  {
    id: "stats-empty",
    title: "Statistics — no data",
    group: "Frame",
    covers: [],
    render: () => frame(<StatsScreen api={emptyApi} now={now} />),
  },
  {
    id: "stats-error",
    title: "Statistics — error",
    group: "Frame",
    covers: [],
    render: () => frame(<StatsScreen api={failingApi} now={now} />),
  },
];
