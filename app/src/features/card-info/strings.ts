/**
 * Every label Card Info shows (P11.18). English only until i18n lands (P15.05), which replaces
 * this module with message lookups; keep the keys stable.
 */
import type { RevlogReviewKind } from "../../ipc/bindings";

export const STRINGS = {
  title: "Card Info",
  loading: "Loading card info…",
  none: {
    title: "No card selected",
    body: "Select a card in the browser or while studying to see its history.",
  },
  error: {
    title: "Couldn’t load this card",
    notFound: "This card no longer exists. It may have been deleted.",
    body: "Try again. Your collection wasn’t changed.",
    retry: "Try again",
  },
  actions: {
    label: "Card actions",
    browse: "Browse",
    edit: "Edit Note",
  },
  facts: {
    label: "Card details",
    added: "Added",
    firstReview: "First review",
    latestReview: "Latest review",
    due: "Next review",
    position: "Place in the new cards",
    interval: "Time between reviews",
    ease: "Ease",
    reviews: "Times reviewed",
    lapses: "Times forgotten",
    averageTime: "Average time",
    totalTime: "Total time",
    notetype: "Note type",
    template: "Card type",
    deck: "Deck",
    cardId: "Card ID",
    noteId: "Note ID",
    never: "Never",
    newCard: "New card",
    positionValue: (n: number) => `#${String(n)}`,
  },
  memory: {
    label: "How well you know it",
    retrievability: "Chance you remember it now",
    stability: "Memory lasts about",
    difficulty: "Difficulty",
    desiredRetention: "How much you want to remember",
    /** Difficulty in words; the 0-100 % value is under Technical details. */
    levels: { easy: "Easy", medium: "Medium", hard: "Hard" },
  },
  /** Everything a layperson never needs first; closed by default. */
  technical: {
    title: "Technical details",
    retrievability: "Retrievability (FSRS)",
    stability: "Stability (FSRS)",
    difficulty: "Difficulty (FSRS)",
    desiredRetention: "Desired retention",
    ease: "Ease (SM-2)",
  },
  chart: {
    title: "Time between reviews",
    xLabel: "Review",
    series: "Days between reviews",
    empty: "No reviews yet. The chart appears after the first answer.",
  },
  revlog: {
    label: "Review history",
    date: "Date",
    type: "Type",
    rating: "Rating",
    interval: "Next review in",
    ease: "Ease",
    difficulty: "Difficulty",
    time: "Time",
    empty: "No reviews yet",
    kinds: {
      learning: "Learn",
      review: "Review",
      relearning: "Relearn",
      filtered: "Filtered",
      manual: "Manual",
      rescheduled: "Rescheduled",
    } satisfies Record<RevlogReviewKind, string>,
    buttons: ["Manual", "Again", "Hard", "Good", "Easy"] as const,
  },
} as const;
