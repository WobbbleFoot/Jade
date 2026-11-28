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
    again: "Answered Again",
    correct: "Correct",
    matureCorrect: "Correct on well-known cards",
    learn: "Learning",
    review: "Review",
    relearn: "Relearning",
    filtered: "Filtered",
  },
  futureDue: {
    title: "Coming up",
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
    young: "Recently learned",
    mature: "Well known",
    filtered: "Filtered",
  } satisfies Record<ReviewKind, string>,
  cardCounts: {
    title: "Card counts",
    centre: "cards",
    kinds: {
      new: "New",
      learn: "Learning",
      relearn: "Relearning",
      young: "Recently learned",
      mature: "Well known",
      suspended: "Suspended",
      buried: "Buried",
    } satisfies Record<CardCountKind, string>,
  },
  intervals: {
    title: "Time between reviews",
    xLabel: "Time until next review",
    series: "Cards",
    subtitle: "How long cards wait before you see them again.",
  },
  /** SM-2 shows "Ease", FSRS shows "Difficulty"; both share the plain-language subtitle (§1 rule 10). */
  ease: {
    title: "Ease",
    xLabel: "Ease",
    series: "Cards",
    subtitle: "Cards further right are easier for you.",
  },
  difficulty: {
    title: "Difficulty",
    xLabel: "Difficulty",
    series: "Cards",
    subtitle: "Cards further right are harder for you.",
  },
  stability: {
    title: "How long memories last",
    xLabel: "Memory lasts about",
    series: "Cards",
    subtitle: "How long each card should stay in your memory. Also called stability.",
  },
  retrievability: {
    title: "Chance you remember it",
    xLabel: "Chance you remember it now",
    series: "Cards",
    subtitle:
      "Your estimated chance of remembering each card if asked today. Also called retrievability.",
  },
  hours: {
    title: "Time of day",
    xLabel: "Hour",
    correct: "Remembered",
    incorrect: "Forgot",
  },
  buttons: {
    title: "Answer buttons",
    xLabel: "How well known",
    kinds: { learning: "Learning", young: "Recently learned", mature: "Well known" },
    again: "Again",
    hard: "Hard",
    good: "Good",
    easy: "Easy",
  },
  added: { title: "Added", xLabel: "Day", series: "Cards added" },
  retention: {
    title: "How often you remember",
    subtitle:
      "How often you pressed Hard, Good or Easy instead of Again on reviews. Also called true retention. Learning steps are not counted.",
    periods: {
      today: "Today",
      yesterday: "Yesterday",
      week: "Last week",
      month: "Last month",
      year: "Last year",
      allTime: "All time",
    } satisfies Record<RetentionPeriod, string>,
    young: "Recently learned",
    mature: "Well known",
    total: "Total",
    passed: "Remembered",
    failed: "Forgot",
    retention: "Share remembered",
    period: "Period",
  },
} as const;
