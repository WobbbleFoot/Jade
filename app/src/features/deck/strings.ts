/** Labels for the deck overview and completion screens (P11.02, AW-REF-b). */
import { currentLocale } from "../../i18n";
import { t } from "../../i18n/ns/deck";
import type { Wait } from "./model";

/** Short work time for the Study pill: "< 1 min", "12 min", "2 h", "1 h 47 min". */
function shortTime(minutes: number): string {
  if (minutes < 1) return t("deck.time.underMinute");
  const total = Math.round(minutes);
  if (total < 60) return t("deck.time.minutes", { n: total });
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? t("deck.time.hours", { h }) : t("deck.time.hoursMinutes", { h, m });
}

export const STRINGS = {
  back: t("deck.back"),
  backToday: t("deck.backToday"),
  backGeneric: t("deck.backGeneric"),
  /** "In {name}" split around the name, so the page can isolate each parent's name. */
  fullNameParts: () => t("deck.fullName", { name: "\uE000" }).split("\uE000"),
  count: (n: number) => t("deck.count", { n }),
  fullName: (name: string) => t("deck.fullName", { name }),
  counts: {
    label: t("deck.counts.label"),
    new: t("deck.counts.new"),
    learning: t("deck.counts.learning"),
    review: t("deck.counts.review"),
  },
  actions: {
    study: t("deck.actions.study"),
    /** "Study Now · 1 min" (DESIGN_SYSTEM §5.2); just "Study Now" when core has no estimate. */
    studyFor: (minutes: number | null) =>
      minutes === null
        ? t("deck.actions.study")
        : t("deck.actions.studyFor", { time: shortTime(minutes) }),
    customStudy: t("deck.actions.customStudy"),
    options: t("deck.actions.options"),
    browse: t("deck.actions.browse"),
  },
  description: {
    label: t("deck.description.label"),
    title: t("deck.description.title"),
    done: t("deck.description.done"),
    more: t("deck.description.more"),
    discardTitle: t("deck.description.discardTitle"),
    discardMessage: t("deck.description.discardMessage"),
    discard: t("deck.description.discard"),
    keepEditing: t("deck.description.keepEditing"),
    less: t("deck.description.less"),
  },
  more: {
    label: (name: string) => t("deck.more.label", { name }),
    menu: t("deck.more.menu"),
    stats: t("deck.more.stats"),
    description: t("deck.more.description"),
    export: t("deck.more.export"),
    rename: t("deck.more.rename"),
  },
  rename: {
    title: t("deck.rename.title"),
    label: t("deck.rename.label"),
    hint: t("deck.rename.hint"),
    save: t("deck.rename.save"),
    cancel: t("deck.rename.cancel"),
    failed: t("deck.rename.failed"),
  },
  comingUp: {
    title: t("deck.comingUp.title"),
    label: (counts: readonly number[]) =>
      t("deck.comingUp.label", { days: counts.length, counts: counts.join(", ") }),
    today: t("deck.comingUp.today"),
    /** The bar's day: "Today", then the locale's short weekday. */
    weekday: (i: number, from: Date) => {
      if (i === 0) return t("deck.comingUp.today");
      const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
      return new Intl.DateTimeFormat(currentLocale(), { weekday: "short" }).format(day);
    },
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
