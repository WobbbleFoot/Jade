/**
 * Every label of the study screens. English only until i18n lands (P15.05), which replaces this
 * module with message lookups; keep the keys stable.
 */
const n = (amount: number) => String(amount);

export const STUDY_STRINGS = {
  region: "Study",
  counts: {
    label: "Cards left",
    /** Read after the number by screen readers ("12 new"). */
    kinds: { new: "new", learning: "learning", review: "to review" },
    current: "current card",
  },
  card: "Card",
  /** The scrollable area around the card (focusable for keyboard scrolling). */
  cardArea: "Card area",
  showAnswer: "Show Answer",
  keys: { space: "Space" },
  answerBar: "Answer",
  ratings: {
    again: "Again",
    hard: "Hard",
    good: "Good",
    easy: "Easy",
  },
  /** Accessible name of an answer button: "Good, next in 1d". */
  /** Spoken between the rating and its interval on answer buttons. */
  nextIn: ", next in",
  ratingWithInterval: (rating: string, interval: string) => `${rating}, next in ${interval}`,
  loading: "Loading the next card…",
  done: {
    title: "All caught up",
    description: "There are no more cards due in this deck right now.",
    back: "Back to Decks",
  },
  error: {
    title: "Couldn't load the next card",
    retry: "Try Again",
  },
  end: "End",
  units: {
    seconds: (amount: number) => `${n(amount)}s`,
    minutes: (amount: number) => `${n(amount)}m`,
    hours: (amount: number) => `${n(amount)}h`,
    days: (amount: number) => `${n(amount)}d`,
    months: (amount: number) => `${n(amount)}mo`,
    years: (amount: number) => `${n(amount)}y`,
  },
} as const;
