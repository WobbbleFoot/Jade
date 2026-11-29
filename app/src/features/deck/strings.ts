/** Labels for the deck overview and completion screens (P11.02); i18n arrives with P15.05. */
import { t } from "../../i18n/ns/deck";
import type { Wait } from "./model";

export const STRINGS = {
  back: t("deck.back"),
  fullName: (name: string) => t("deck.fullName", { name }),
  counts: {
    label: t("deck.counts.label"),
    new: t("deck.counts.new"),
    learning: t("deck.counts.learning"),
    review: t("deck.counts.review"),
  },
  estimate: (text: string) => t("deck.estimate", { text }),
  actions: {
    study: t("deck.actions.study"),
    customStudy: t("deck.actions.customStudy"),
    options: t("deck.actions.options"),
    browse: t("deck.actions.browse"),
  },
  description: { label: t("deck.description.label") },
  comingUp: {
    title: t("deck.comingUp.title"),
    label: (counts: readonly number[]) =>
      t("deck.comingUp.label", { days: counts.length, counts: counts.join(", ") }),
    today: t("deck.comingUp.today"),
    day: (i: number, n: number) =>
      t("deck.comingUp.day", { when: i === 0 ? "today" : i === 1 ? "tomorrow" : "later", i, n }),
    none: t("deck.comingUp.none"),
  },
  done: {
    title: t("deck.done.title"),
    body: t("deck.done.body"),
    learning: (cards: number) => t("deck.done.learning", { cards }),
    wait: (w: Wait) => t("deck.done.wait", { unit: w.unit, value: w.value }),
    nextDay: (when: "today" | "tomorrow" | "later", time: string) =>
      t("deck.done.nextDay", { when, time }),
    reviewLimit: t("deck.done.reviewLimit"),
    newLimit: t("deck.done.newLimit"),
    buried: t("deck.done.buried"),
    unbury: t("deck.done.unbury"),
    unburied: (n: number) => t("deck.done.unburied", { n }),
    undo: t("deck.done.undo"),
    unburyFailed: t("deck.done.unburyFailed"),
    filtered: t("deck.done.filtered"),
    backToDecks: t("deck.done.backToDecks"),
  },
  empty: {
    title: t("deck.empty.title"),
    body: t("deck.empty.body"),
    addCards: t("deck.empty.addCards"),
    addFailed: t("deck.empty.addFailed"),
    import: t("deck.empty.import"),
  },
  error: {
    title: t("deck.error.title"),
    retry: t("deck.error.retry"),
    notFound: t("deck.error.notFound"),
  },
  loading: t("deck.loading"),
  studyFailed: t("deck.studyFailed"),
} as const;
