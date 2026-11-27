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
    due: "Due",
    position: "Position",
    interval: "Interval",
    ease: "Ease",
    reviews: "Reviews",
    lapses: "Lapses",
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
    label: "Memory (FSRS)",
    difficulty: "Difficulty",
    stability: "Stability",
    retrievability: "Retrievability",
    desiredRetention: "Desired retention",
  },
  chart: {
    title: "Interval over time",
    xLabel: "Review",
    series: "Interval (days)",
    empty: "No reviews yet. The chart appears after the first answer.",
  },
  revlog: {
    label: "Review history",
    date: "Date",
    type: "Type",
    rating: "Rating",
    interval: "Interval",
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
