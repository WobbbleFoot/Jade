/**
 * Every label of the study screens. English only until i18n lands (P15.05), which replaces this
 * module with message lookups; keep the keys stable.
 */
import { currentLocale } from "../../i18n";
import { t } from "../../i18n/ns/study";

export const STUDY_STRINGS = {
  region: t("study.region"),
  counts: {
    label: t("study.counts.label"),
    /** Read after the number by screen readers ("12 new"). */
    kinds: {
      new: t("study.counts.kinds.new"),
      learning: t("study.counts.kinds.learning"),
      review: t("study.counts.kinds.review"),
    },
    current: t("study.counts.current"),
    /** Each count's tooltip ("4 new"). */
    tips: {
      new: (count: number) => t("study.counts.tips.new", { count }),
      learning: (count: number) => t("study.counts.tips.learning", { count }),
      review: (count: number) => t("study.counts.tips.review", { count }),
    },
  },
  card: t("study.card"),
  /** The scrollable area around the card (focusable for keyboard scrolling). */
  cardArea: t("study.cardArea"),
  showAnswer: t("study.showAnswer"),
  /** Reviewer title when "Study All" covers the whole collection. */
  allDecks: t("study.allDecks"),
  keys: { space: t("study.keys.space"), undo: t("study.keys.undo") },
  /** Joins a deck path's parts in the bar: "Spanish › Vocabulary" (never the raw "::"). */
  deckPathSeparator: t("study.deckPathSeparator"),
  /** The session bar's accessible name. */
  sessionProgress: t("study.sessionProgress"),
  /** The undo chip offered for 5 s after each answer, naming it: "Undo Good". */
  undoAnswer: (answer: string) => t("study.undoAnswer", { answer }),
  answerBar: t("study.answerBar"),
  ratings: {
    again: t("study.ratings.again"),
    hard: t("study.ratings.hard"),
    good: t("study.ratings.good"),
    easy: t("study.ratings.easy"),
  },
  /** An answer button's accessible name with its interval: "Good, in 4 days". */
  answerName: (rating: string, interval: string) => t("study.answerName", { rating, interval }),
  loading: t("study.loading"),
  done: {
    title: t("study.done.title"),
    description: t("study.done.description"),
    back: t("study.done.back"),
  },
  error: {
    title: t("study.error.title"),
    retry: t("study.error.retry"),
  },
  end: t("study.end"),
  /** The bar's leave button (its own key, so it can change apart from the time-limit sheet's). */
  leave: t("study.leave"),
  /** P11.05: the ••• menu, action toasts and the timer. */
  menu: {
    label: t("study.menu.label"),
    edit: t("study.menu.edit"),
    flag: t("study.menu.flag"),
    mark: t("study.menu.mark"),
    buryCard: t("study.menu.buryCard"),
    buryNote: t("study.menu.buryNote"),
    suspendCard: t("study.menu.suspendCard"),
    suspendNote: t("study.menu.suspendNote"),
    cardInfo: t("study.menu.cardInfo"),
    replay: t("study.menu.replay"),
    record: t("study.menu.record"),
    options: t("study.menu.options"),
    deleteNote: t("study.menu.deleteNote"),
    undo: t("study.menu.undo"),
    redo: t("study.menu.redo"),
  },
  flags: {
    none: t("study.flags.none"),
    red: t("study.flags.red"),
    orange: t("study.flags.orange"),
    green: t("study.flags.green"),
    blue: t("study.flags.blue"),
    pink: t("study.flags.pink"),
    turquoise: t("study.flags.turquoise"),
    purple: t("study.flags.purple"),
  },
  actions: {
    buriedCard: t("study.actions.buriedCard"),
    buriedNote: t("study.actions.buriedNote"),
    suspendedCard: t("study.actions.suspendedCard"),
    suspendedNote: t("study.actions.suspendedNote"),
    flagged: (colour: string) =>
      t("study.actions.flagged", { colour: colour.toLocaleLowerCase(currentLocale()) }),
    flagCleared: t("study.actions.flagCleared"),
    marked: t("study.actions.marked"),
    unmarked: t("study.actions.unmarked"),
    deletedNote: t("study.actions.deletedNote"),
    undid: (what: string) => t("study.actions.undid", { what }),
    redid: (what: string) => t("study.actions.redid", { what }),
    undo: t("study.actions.undo"),
    failed: t("study.actions.failed"),
    nothingToUndo: t("study.actions.nothingToUndo"),
    notYet: (what: string) => t("study.actions.notYet", { what }),
    windowFailed: t("study.actions.windowFailed"),
    noVoice: (lang: string) => t("study.actions.noVoice", { lang }),
  },
  ops: {
    answerCard: t("study.ops.answerCard"),
    bury: t("study.ops.bury"),
    suspend: t("study.ops.suspend"),
    setFlag: t("study.ops.setFlag"),
    toggleMark: t("study.ops.toggleMark"),
    removeNotes: t("study.ops.removeNotes"),
    updateNote: t("study.ops.updateNote"),
    default: t("study.ops.default"),
  },
  timer: { label: t("study.timer.label") },
  /** P11.05b: modes. */
  modes: {
    remindQuestion: t("study.modes.remindQuestion"),
    remindAnswer: t("study.modes.remindAnswer"),
    timeUpTitle: t("study.modes.timeUpTitle"),
    timeUpBody: (cards: number, minutes: number) => t("study.modes.timeUpBody", { cards, minutes }),
    continue: t("study.modes.continue"),
    end: t("study.modes.end"),
    leech: t("study.modes.leech"),
    autoAdvanceOn: t("study.modes.autoAdvanceOn"),
  },
  units: {
    seconds: (amount: number) => t("study.units.seconds", { amount }),
    minutes: (amount: number) => t("study.units.minutes", { amount }),
    hours: (amount: number) => t("study.units.hours", { amount }),
    days: (amount: number) => t("study.units.days", { amount }),
    months: (amount: number) => t("study.units.months", { amount }),
    years: (amount: number) => t("study.units.years", { amount }),
  },
  /** Spelled-out units for the long answer-interval label ("1 hour", "4 days", "10 min"). */
  unitsLong: {
    seconds: (amount: number) => t("study.unitsLong.seconds", { amount }),
    minutes: (amount: number) => t("study.unitsLong.minutes", { amount }),
    hours: (amount: number) => t("study.unitsLong.hours", { amount }),
    days: (amount: number) => t("study.unitsLong.days", { amount }),
    months: (amount: number) => t("study.unitsLong.months", { amount }),
    years: (amount: number) => t("study.unitsLong.years", { amount }),
  },
  /** Wraps a long interval: "in 1 day", or "in under 10 min" below the learn-ahead limit. */
  interval: {
    in: (interval: string) => t("study.interval.in", { interval }),
    inUnder: (interval: string) => t("study.interval.inUnder", { interval }),
  },
} as const;
