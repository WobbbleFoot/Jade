/**
 * Every label the Statistics screen shows (P11.14). English only until i18n lands (P15.05);
 * keep the keys stable.
 */
import { t } from "../../i18n/ns/stats";
import type { CardCountKind, RetentionPeriod, ReviewKind } from "../../design/charts/adapters";

export const STRINGS = {
  title: t("stats.title"),
  scope: {
    label: t("stats.scope.label"),
    collection: t("stats.scope.collection"),
    deck: t("stats.scope.deck"),
  },
  range: {
    label: t("stats.range.label"),
    month: t("stats.range.month"),
    year: t("stats.range.year"),
    all: t("stats.range.all"),
  },
  axis: {
    today: t("stats.axis.today"),
    /** Day offset labels: "+3d" / "−12d". */
    dayAhead: (n: number) => t("stats.axis.dayAhead", { n }),
    dayAgo: (n: number) => t("stats.axis.dayAgo", { n }),
    /** Compact histogram spans: "5d", "3mo", "2y". */
    days: (n: number) => t("stats.axis.days", { n }),
    months: (n: number) => t("stats.axis.months", { n }),
    years: (n: number) => t("stats.axis.years", { n }),
  },
  loading: t("stats.loading"),
  error: {
    title: t("stats.error.title"),
    body: t("stats.error.body"),
    retry: t("stats.error.retry"),
  },
  empty: {
    title: t("stats.empty.title"),
    body: t("stats.empty.body"),
  },
  today: {
    title: t("stats.today.title"),
    none: t("stats.today.none"),
    studied: (n: number, min: number) => t("stats.today.studied", { n, min }),
    again: t("stats.today.again"),
    correct: t("stats.today.correct"),
    matureCorrect: t("stats.today.matureCorrect"),
    learn: t("stats.today.learn"),
    review: t("stats.today.review"),
    relearn: t("stats.today.relearn"),
    filtered: t("stats.today.filtered"),
  },
  futureDue: {
    far: t("stats.futureDue.far"),
    title: t("stats.futureDue.title"),
    xLabel: t("stats.futureDue.xLabel"),
    backlog: t("stats.futureDue.backlog"),
    browseToday: t("stats.futureDue.browseToday"),
    browseTomorrow: t("stats.futureDue.browseTomorrow"),
    cards: t("stats.futureDue.cards"),
  },
  calendar: { title: t("stats.calendar.title"), unit: t("stats.calendar.unit") },
  reviews: {
    title: t("stats.reviews.title"),
    far: t("stats.reviews.far"),
    metric: t("stats.reviews.metric"),
    count: t("stats.reviews.count"),
    time: t("stats.reviews.time"),
    xLabel: t("stats.reviews.xLabel"),
    minutes: (n: number) => t("stats.reviews.minutes", { n: Math.round(n) }),
  },
  reviewKinds: {
    learn: t("stats.reviewKinds.learn"),
    relearn: t("stats.reviewKinds.relearn"),
    young: t("stats.reviewKinds.young"),
    mature: t("stats.reviewKinds.mature"),
    filtered: t("stats.reviewKinds.filtered"),
  } satisfies Record<ReviewKind, string>,
  cardCounts: {
    title: t("stats.cardCounts.title"),
    centre: t("stats.cardCounts.centre"),
    kinds: {
      new: t("stats.cardCounts.kinds.new"),
      learn: t("stats.cardCounts.kinds.learn"),
      relearn: t("stats.cardCounts.kinds.relearn"),
      young: t("stats.cardCounts.kinds.young"),
      mature: t("stats.cardCounts.kinds.mature"),
      suspended: t("stats.cardCounts.kinds.suspended"),
      buried: t("stats.cardCounts.kinds.buried"),
    } satisfies Record<CardCountKind, string>,
  },
  intervals: {
    title: t("stats.intervals.title"),
    xLabel: t("stats.intervals.xLabel"),
    series: t("stats.intervals.series"),
    subtitle: t("stats.intervals.subtitle"),
  },
  /** SM-2 shows "Ease", FSRS shows "Difficulty"; both share the plain-language subtitle (§1 rule 10). */
  ease: {
    title: t("stats.ease.title"),
    xLabel: t("stats.ease.xLabel"),
    series: t("stats.ease.series"),
    subtitle: t("stats.ease.subtitle"),
  },
  difficulty: {
    title: t("stats.difficulty.title"),
    xLabel: t("stats.difficulty.xLabel"),
    series: t("stats.difficulty.series"),
    subtitle: t("stats.difficulty.subtitle"),
  },
  stability: {
    title: t("stats.stability.title"),
    xLabel: t("stats.stability.xLabel"),
    series: t("stats.stability.series"),
    subtitle: t("stats.stability.subtitle"),
  },
  retrievability: {
    title: t("stats.retrievability.title"),
    xLabel: t("stats.retrievability.xLabel"),
    series: t("stats.retrievability.series"),
    subtitle: t("stats.retrievability.subtitle"),
  },
  hours: {
    title: t("stats.hours.title"),
    xLabel: t("stats.hours.xLabel"),
    correct: t("stats.hours.correct"),
    incorrect: t("stats.hours.incorrect"),
  },
  buttons: {
    title: t("stats.buttons.title"),
    xLabel: t("stats.buttons.xLabel"),
    kinds: {
      learning: t("stats.buttons.kinds.learning"),
      young: t("stats.buttons.kinds.young"),
      mature: t("stats.buttons.kinds.mature"),
    },
    again: t("stats.buttons.again"),
    hard: t("stats.buttons.hard"),
    good: t("stats.buttons.good"),
    easy: t("stats.buttons.easy"),
  },
  added: {
    title: t("stats.added.title"),
    xLabel: t("stats.added.xLabel"),
    far: t("stats.added.far"),
    series: t("stats.added.series"),
  },
  retention: {
    title: t("stats.retention.title"),
    subtitle: t("stats.retention.subtitle"),
    /** Tooltip on the Last year / All time rows: they only see the selected range's reviews. */
    rangeHint: t("stats.retention.rangeHint"),
    periods: {
      today: t("stats.retention.periods.today"),
      yesterday: t("stats.retention.periods.yesterday"),
      week: t("stats.retention.periods.week"),
      month: t("stats.retention.periods.month"),
      year: t("stats.retention.periods.year"),
      allTime: t("stats.retention.periods.allTime"),
    } satisfies Record<RetentionPeriod, string>,
    young: t("stats.retention.young"),
    mature: t("stats.retention.mature"),
    total: t("stats.retention.total"),
    passed: t("stats.retention.passed"),
    failed: t("stats.retention.failed"),
    retention: t("stats.retention.retention"),
    period: t("stats.retention.period"),
  },
} as const;
