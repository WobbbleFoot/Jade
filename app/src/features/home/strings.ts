/**
 * Every label the Today screen shows (P11.01). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable.
 */
import { currentLocale } from "../../i18n";
import { format } from "../../i18n/format";
import { t } from "../../i18n/ns/home";
import type { TimeOfDay } from "./model";

export const STRINGS = {
  /**
   * A count in the locale's grouping ("28,515"), for numbers set apart from their words. A number
   * is not a message: it is formatted for the locale, never wrapped as text (a right-to-left
   * locale would otherwise make the number an island of its own and move it past its words).
   */
  count: (n: number) => format("{n, number}", { n }, currentLocale()),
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
      n === null
        ? null
        : n < 1
          ? t("home.summary.underOneMinute")
          : t("home.summary.aboutMinutes", { n: Math.round(n) }),
    studyAll: t("home.summary.studyAll"),
  },
  /** The hero's sentence (DESIGN_SYSTEM §5.1). The count is shown bold before these words. */
  lead: {
    cards: (n: number, kind: "waiting" | "toGo") =>
      kind === "waiting" ? t("home.lead.waiting", { n }) : t("home.lead.toGo", { n }),
    /** A-P05.05: nothing when core has no estimate; an hour or more reads "1 h 47 min". */
    about: (minutes: number | null) => {
      if (minutes === null) return null;
      if (minutes < 1) return t("home.lead.underMinute");
      const total = Math.round(minutes);
      if (total < 60) return t("home.lead.aboutMinutes", { n: total });
      const h = Math.floor(total / 60);
      const m = total % 60;
      return m === 0
        ? t("home.lead.aboutHours", { h })
        : t("home.lead.aboutHoursMinutes", { h, m });
    },
    done: t("home.lead.done"),
  },
  progress: {
    label: t("home.progress.label"),
    value: (done: number, total: number) => t("home.progress.value", { done, total }),
    /** Under the number inside the hero ring: "of 14". */
    of: (total: number) => t("home.progress.of", { total }),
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
    /** Today's tile list (§5.1). */
    due: t("home.decks.due"),
    moreDue: (n: number) => t("home.decks.moreDue", { n }),
    nothingDue: (n: number) => t("home.decks.nothingDue", { n }),
    /** The link to the Decks page. */
    all: (n: number) => t("home.decks.all", { n }),
    /** The Decks page's sentence under its title (§5.1a). */
    pageLead: (decks: number, due: number) => t("home.decks.pageLead", { decks, due }),
    column: {
      new: t("home.decks.column.new"),
      learning: t("home.decks.column.learning"),
      review: t("home.decks.column.review"),
    },
  },
  streak: {
    label: t("home.streak.label"),
  },
  menu: {
    study: t("home.menu.study"),
    addCards: t("home.menu.addCards"),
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
    deleted: (name: string, cards: number) => t("home.toast.deleted", { name, cards }),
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
