/**
 * Every label the Statistics screen shows (P11.14). English only until i18n lands (P15.05);
 * keep the keys stable.
 */
import type { CardCountKind, RetentionPeriod, ReviewKind } from "../../design/charts/adapters";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export const STRINGS = {
  title: "Statistics",
  scope: {
    label: "Scope",
    collection: "Whole collection",
    deck: "Current deck",
  },
  range: {
    label: "Period",
    month: "1 Month",
    year: "1 Year",
    all: "All",
  },
  axis: {
    today: "Today",
    /** Day offset labels: "+3d" / "−12d". */
    dayAhead: (n: number) => `+${String(n)}d`,
    dayAgo: (n: number) => `−${String(n)}d`,
    /** Compact histogram spans: "5d", "3mo", "2y". */
    days: (n: number) => `${String(n)}d`,
    months: (n: number) => `${String(n)}mo`,
    years: (n: number) => `${String(n)}y`,
  },
  loading: "Loading statistics…",
  error: {
    title: "Couldn’t load statistics",
    body: "Your collection wasn’t changed. Try again.",
    retry: "Try again",
  },
  empty: {
    title: "No statistics yet",
    body: "Study a few cards and your progress will show up here.",
  },
  today: {
    title: "Today",
    none: "You haven’t studied any cards today.",
    studied: (n: number, min: number, format: (x: number) => string = String) =>
      `Studied ${format(n)} ${plural(n, "card", "cards")} in ${format(min)} ${plural(min, "minute", "minutes")}.`,
    again: "Again count",
    correct: "Correct",
    matureCorrect: "Mature correct",
    learn: "Learning",
    review: "Review",
    relearn: "Relearning",
    filtered: "Filtered",
  },
  futureDue: {
    title: "Future due",
    xLabel: "Day",
    backlog: "Includes overdue cards in “Today”.",
    browseToday: "Browse cards due today",
    browseTomorrow: "Browse cards due tomorrow",
    cards: "Cards",
  },
  calendar: { title: "Calendar", unit: "reviews" },
  reviews: {
    title: "Reviews",
    metric: "Show",
    count: "Count",
    time: "Time",
    xLabel: "Day",
    minutes: (n: number) => `${String(Math.round(n))} min`,
  },
  reviewKinds: {
    learn: "Learning",
    relearn: "Relearning",
    young: "Young",
    mature: "Mature",
    filtered: "Filtered",
  } satisfies Record<ReviewKind, string>,
  cardCounts: {
    title: "Card counts",
    centre: "cards",
    kinds: {
      new: "New",
      learn: "Learning",
      relearn: "Relearning",
      young: "Young",
      mature: "Mature",
      suspended: "Suspended",
      buried: "Buried",
    } satisfies Record<CardCountKind, string>,
  },
  intervals: { title: "Review intervals", xLabel: "Interval", series: "Cards" },
  /** SM-2 shows "Ease", FSRS shows "Difficulty"; both share the plain-language subtitle (§1 rule 10). */
  ease: {
    title: "Ease",
    xLabel: "Ease setting",
    series: "Cards",
    subtitle: "How hard cards are for you",
  },
  difficulty: {
    title: "Difficulty",
    xLabel: "Difficulty level",
    series: "Cards",
    subtitle: "How hard cards are for you",
  },
  stability: { title: "Card stability", xLabel: "Stability", series: "Cards" },
  retrievability: { title: "Card retrievability", xLabel: "Retrievability", series: "Cards" },
  hours: {
    title: "Hourly breakdown",
    xLabel: "Hour",
    correct: "Correct",
    incorrect: "Again",
  },
  buttons: {
    title: "Answer buttons",
    xLabel: "Card type",
    kinds: { learning: "Learning", young: "Young", mature: "Mature" },
    again: "Again",
    hard: "Hard",
    good: "Good",
    easy: "Easy",
  },
  added: { title: "Added", xLabel: "Day", series: "Cards added" },
  retention: {
    title: "True retention",
    periods: {
      today: "Today",
      yesterday: "Yesterday",
      week: "Last week",
      month: "Last month",
      year: "Last year",
      allTime: "All time",
    } satisfies Record<RetentionPeriod, string>,
    young: "Young",
    mature: "Mature",
    total: "Total",
    passed: "Passed",
    failed: "Failed",
    retention: "Retention",
    period: "Period",
  },
} as const;
