/** Labels for the deck overview and completion screens (P11.02); i18n arrives with P15.05. */
import type { Wait } from "./model";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export const STRINGS = {
  back: "Decks",
  fullName: (name: string) => `In ${name}`,
  counts: {
    label: "Cards due today",
    new: "New",
    learning: "Learning",
    review: "To Review",
  },
  estimate: (text: string) => `Estimated time: ${text}`,
  actions: {
    study: "Study Now",
    customStudy: "Custom Study…",
    options: "Options",
    browse: "Browse deck",
  },
  description: { label: "Description" },
  comingUp: {
    title: "Coming up",
    label: (counts: readonly number[]) =>
      `Cards due in the next ${String(counts.length)} days: ${counts.join(", ")}`,
    today: "Today",
    day: (i: number, n: number) =>
      `${i === 0 ? "Today" : i === 1 ? "Tomorrow" : `In ${String(i)} days`}: ${String(n)} ${plural(n, "card", "cards")}`,
    none: "Nothing is due in the next week.",
  },
  done: {
    title: "Done for today",
    body: "You’ve finished the cards due in this deck.",
    learning: (cards: number) =>
      `${String(cards)} ${plural(cards, "card is", "cards are")} still learning.`,
    wait: (w: Wait) =>
      w.unit === "seconds"
        ? `Next one in ${String(w.value)} ${plural(w.value, "second", "seconds")}`
        : w.unit === "minutes"
          ? `Next one in ${String(w.value)} ${plural(w.value, "minute", "minutes")}`
          : `Next one in ${String(w.value)} ${plural(w.value, "hour", "hours")}`,
    nextDay: (when: "today" | "tomorrow" | "later", time: string) =>
      `New cards arrive ${when === "later" ? "after" : when} at ${time}.`,
    reviewLimit:
      "More reviews are waiting, but today’s review limit is reached. Raise it in Options, or use Custom Study.",
    newLimit:
      "More new cards are waiting, but today’s new-card limit is reached. Raise it in Options, or use Custom Study.",
    buried: "Some cards are buried until tomorrow.",
    unbury: "Unbury cards",
    unburied: (n: number) => `Unburied ${String(n)} ${plural(n, "card", "cards")}`,
    undo: "Undo",
    unburyFailed: "Couldn’t unbury the cards.",
    filtered:
      "This is a filtered deck. It only holds cards matching its search; open Options to rebuild it.",
    backToDecks: "Back to Decks",
  },
  empty: {
    title: "This deck has no cards yet",
    body: "Add cards to it, or import a deck.",
  },
  error: {
    title: "Couldn’t open this deck",
    retry: "Try again",
    notFound: "This deck no longer exists.",
  },
  loading: "Loading deck",
  studyFailed: "Couldn’t start studying.",
} as const;
