/** Labels for the deck overview and completion screens (P11.02); i18n arrives with P15.05. */
import { t } from "../../i18n";
import type { Wait } from "./model";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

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
      `Cards due in the next ${String(counts.length)} days: ${counts.join(", ")}`,
    today: t("deck.comingUp.today"),
    day: (i: number, n: number) =>
      `${i === 0 ? "Today" : i === 1 ? "Tomorrow" : `In ${String(i)} days`}: ${String(n)} ${plural(n, "card", "cards")}`,
    none: t("deck.comingUp.none"),
  },
  done: {
    title: t("deck.done.title"),
    body: t("deck.done.body"),
    learning: (cards: number) => t("deck.done.learning", { cards }),
    wait: (w: Wait) =>
      w.unit === "seconds"
        ? `Next one in ${String(w.value)} ${plural(w.value, "second", "seconds")}`
        : w.unit === "minutes"
          ? `Next one in ${String(w.value)} ${plural(w.value, "minute", "minutes")}`
          : `Next one in ${String(w.value)} ${plural(w.value, "hour", "hours")}`,
    nextDay: (when: "today" | "tomorrow" | "later", time: string) =>
      `New cards arrive ${when === "later" ? "after" : when} at ${time}.`,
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
  },
  error: {
    title: t("deck.error.title"),
    retry: t("deck.error.retry"),
    notFound: t("deck.error.notFound"),
  },
  loading: t("deck.loading"),
  studyFailed: t("deck.studyFailed"),
} as const;
