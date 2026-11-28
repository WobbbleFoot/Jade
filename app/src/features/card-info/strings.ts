/**
 * Every label Card Info shows (P11.18). English only until i18n lands (P15.05), which replaces
 * this module with message lookups; keep the keys stable.
 */
import { t } from "../../i18n/ns/cardInfo";
import type { RevlogReviewKind } from "../../ipc/bindings";

export const STRINGS = {
  title: t("cardInfo.title"),
  loading: t("cardInfo.loading"),
  none: {
    title: t("cardInfo.none.title"),
    body: t("cardInfo.none.body"),
  },
  error: {
    title: t("cardInfo.error.title"),
    notFound: t("cardInfo.error.notFound"),
    body: t("cardInfo.error.body"),
    retry: t("cardInfo.error.retry"),
  },
  actions: {
    label: t("cardInfo.actions.label"),
    browse: t("cardInfo.actions.browse"),
    edit: t("cardInfo.actions.edit"),
  },
  facts: {
    label: t("cardInfo.facts.label"),
    added: t("cardInfo.facts.added"),
    firstReview: t("cardInfo.facts.firstReview"),
    latestReview: t("cardInfo.facts.latestReview"),
    due: t("cardInfo.facts.due"),
    position: t("cardInfo.facts.position"),
    interval: t("cardInfo.facts.interval"),
    ease: t("cardInfo.facts.ease"),
    reviews: t("cardInfo.facts.reviews"),
    lapses: t("cardInfo.facts.lapses"),
    averageTime: t("cardInfo.facts.averageTime"),
    totalTime: t("cardInfo.facts.totalTime"),
    notetype: t("cardInfo.facts.notetype"),
    template: t("cardInfo.facts.template"),
    deck: t("cardInfo.facts.deck"),
    cardId: t("cardInfo.facts.cardId"),
    noteId: t("cardInfo.facts.noteId"),
    never: t("cardInfo.facts.never"),
    newCard: t("cardInfo.facts.newCard"),
    positionValue: (n: number) => t("cardInfo.facts.positionValue", { n }),
  },
  memory: {
    label: t("cardInfo.memory.label"),
    retrievability: t("cardInfo.memory.retrievability"),
    stability: t("cardInfo.memory.stability"),
    difficulty: t("cardInfo.memory.difficulty"),
    desiredRetention: t("cardInfo.memory.desiredRetention"),
    /** Difficulty in words; the 0-100 % value is under Technical details. */
    levels: {
      easy: t("cardInfo.memory.levels.easy"),
      medium: t("cardInfo.memory.levels.medium"),
      hard: t("cardInfo.memory.levels.hard"),
    },
  },
  /** Everything a layperson never needs first; closed by default. */
  technical: {
    title: t("cardInfo.technical.title"),
    retrievability: t("cardInfo.technical.retrievability"),
    stability: t("cardInfo.technical.stability"),
    difficulty: t("cardInfo.technical.difficulty"),
    desiredRetention: t("cardInfo.technical.desiredRetention"),
    ease: t("cardInfo.technical.ease"),
  },
  chart: {
    title: t("cardInfo.chart.title"),
    xLabel: t("cardInfo.chart.xLabel"),
    series: t("cardInfo.chart.series"),
    empty: t("cardInfo.chart.empty"),
  },
  revlog: {
    label: t("cardInfo.revlog.label"),
    date: t("cardInfo.revlog.date"),
    type: t("cardInfo.revlog.type"),
    rating: t("cardInfo.revlog.rating"),
    interval: t("cardInfo.revlog.interval"),
    ease: t("cardInfo.revlog.ease"),
    difficulty: t("cardInfo.revlog.difficulty"),
    time: t("cardInfo.revlog.time"),
    empty: t("cardInfo.revlog.empty"),
    kinds: {
      learning: t("cardInfo.revlog.kinds.learning"),
      review: t("cardInfo.revlog.kinds.review"),
      relearning: t("cardInfo.revlog.kinds.relearning"),
      filtered: t("cardInfo.revlog.kinds.filtered"),
      manual: t("cardInfo.revlog.kinds.manual"),
      rescheduled: t("cardInfo.revlog.kinds.rescheduled"),
    } satisfies Record<RevlogReviewKind, string>,
    buttons: [
      t("cardInfo.revlog.buttons.manual"),
      t("cardInfo.revlog.buttons.again"),
      t("cardInfo.revlog.buttons.hard"),
      t("cardInfo.revlog.buttons.good"),
      t("cardInfo.revlog.buttons.easy"),
    ] as const,
  },
} as const;
