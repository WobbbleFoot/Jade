/**
 * Every label the Today screen shows (P11.01). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable.
 */
import { t } from "../../i18n";
import type { TimeOfDay } from "./model";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export const STRINGS = {
  greeting: {
    morning: t("home.greeting.morning"),
    afternoon: t("home.greeting.afternoon"),
    evening: t("home.greeting.evening"),
  } satisfies Record<TimeOfDay, string>,
  summary: {
    label: t("home.summary.label"),
    toReview: t("home.summary.toReview"),
    learning: t("home.summary.learning"),
    new: t("home.summary.new"),
    /** A-P05.05: nothing when core has no estimate; "< 1 min" below a minute. */
    aboutMinutes: (n: number | null) =>
      n === null ? null : n < 1 ? "< 1 min" : `about ${String(Math.round(n))} min`,
    studyAll: t("home.summary.studyAll"),
    allDone: t("home.summary.allDone"),
    allDoneBody: t("home.summary.allDoneBody"),
  },
  progress: {
    label: t("home.progress.label"),
    value: (done: number, total: number) => t("home.progress.value", { done, total }),
    caption: (done: number) => t("home.progress.caption", { done }),
  },
  heatmap: {
    title: t("home.heatmap.title"),
    unit: t("home.heatmap.unit"),
  },
  decks: {
    heading: t("home.decks.heading"),
    treeLabel: t("home.decks.treeLabel"),
    menuLabel: t("home.decks.menuLabel"),
    newDeck: t("home.decks.newDeck"),
    study: (name: string) => t("home.decks.study", { name }),
    more: (name: string) => t("home.decks.more", { name }),
    counts: (n: number, l: number, r: number) => t("home.decks.counts", { n, l, r }),
    filtered: t("home.decks.filtered"),
  },
  menu: {
    study: t("home.menu.study"),
    options: t("home.menu.options"),
    rename: t("home.menu.rename"),
    export: t("home.menu.export"),
    delete: t("home.menu.delete"),
    renameLabel: t("home.menu.renameLabel"),
  },
  newDeck: {
    title: t("home.newDeck.title"),
    description: t("home.newDeck.description"),
    nameLabel: t("home.newDeck.nameLabel"),
    placeholder: t("home.newDeck.placeholder"),
    create: t("home.newDeck.create"),
    cancel: t("home.newDeck.cancel"),
  },
  deleteConfirm: {
    title: (name: string) => t("home.deleteConfirm.title", { name }),
    message: t("home.deleteConfirm.message"),
    confirm: t("home.deleteConfirm.confirm"),
    cancel: t("home.deleteConfirm.cancel"),
  },
  toast: {
    deleted: (name: string, cards: number) =>
      cards > 0
        ? `Deleted “${name}” and ${String(cards)} ${plural(cards, "card", "cards")}`
        : `Deleted “${name}”`,
    undo: t("home.toast.undo"),
    restored: (name: string) => t("home.toast.restored", { name }),
    created: (name: string) => t("home.toast.created", { name }),
    moved: (name: string) => t("home.toast.moved", { name }),
    renameFailed: t("home.toast.renameFailed"),
    moveFailed: t("home.toast.moveFailed"),
    deleteFailed: t("home.toast.deleteFailed"),
    createFailed: t("home.toast.createFailed"),
    undoFailed: t("home.toast.undoFailed"),
    studyFailed: t("home.toast.studyFailed"),
    defaultDeck: t("home.toast.defaultDeck"),
  },
  empty: {
    title: t("home.empty.title"),
    import: t("home.empty.import"),
    newDeck: t("home.empty.newDeck"),
    sample: t("home.empty.sample"),
  },
  error: {
    title: t("home.error.title"),
    body: t("home.error.body"),
    retry: t("home.error.retry"),
  },
  loading: t("home.loading"),
} as const;
