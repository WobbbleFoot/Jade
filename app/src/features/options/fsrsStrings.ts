/** Strings for the FSRS options (P11.12). Moves into `i18n/` with P15.05. */
import type { OptionText } from "./strings";

const o = (label: string, note: string, info: string): OptionText => ({ label, note, info });

const PROGRESS: Readonly<Record<string, string>> = {
  "progress.fsrsOptimizing": "Learning from your reviews…",
  "progress.fsrsEvaluating": "Measuring how well the parameters fit…",
  "progress.fsrsRecomputing": "Updating card memory…",
};

export const FSRS_STRINGS = {
  section: "FSRS",
  enable: o(
    "Use FSRS",
    "Plans reviews from a model of your memory instead of fixed ease factors.",
    "FSRS estimates how stable each memory is and schedules the next review for just before you would forget it. It applies to every deck, not just this preset. Turning it on works out a memory estimate for each card from its review history, which can take a moment.",
  ),
  offNote: "FSRS is off. This preset uses the classic ease-based scheduler.",
  recomputing: "Updating card memory…",
  recomputeFailed:
    "Card memory couldn’t be updated. FSRS is on, but older cards may lack estimates.",
  toggleFailed: "That setting couldn’t be changed.",
  retention: {
    label: "Desired retention",
    note: "The chance you want of remembering a card when it’s due.",
    info: "Higher retention means shorter intervals and more reviews each day. The chart below shows the trade-off for this preset.",
  },
  retentionValue: (r: number) => `${Math.round(r * 100)}%`,
  deckRetention: o(
    "Different retention for this deck",
    "Overrides the preset’s retention for this deck only.",
    "Handy for a deck you need to remember better, such as exam material, without changing the other decks that share this preset.",
  ),
  deckRetentionValue: o("This deck’s retention", "", "Desired retention used only for this deck."),
  workload: {
    title: "Workload and retention",
    metricLabel: "Show",
    metrics: {
      reviews: "Reviews per day",
      minutes: "Minutes per day",
      memorised: "Cards memorised",
    },
    xLabel: "Desired retention",
    loading: "Simulating your workload…",
    failed: "The workload preview isn’t available right now.",
    empty: "There’s nothing to simulate yet.",
    readout: (r: string, reviews: string, minutes: string) =>
      `At ${r}: about ${reviews} reviews and ${minutes} minutes a day.`,
    reviewsValue: (n: number) => n.toLocaleString("en", { maximumFractionDigits: 0 }),
    minutesValue: (n: number) => n.toLocaleString("en", { maximumFractionDigits: 0 }),
    note: "A simulation over the next year, based on this preset’s limits and your current cards.",
  },
  params: {
    label: "Parameters",
    note: "The numbers FSRS uses to model your memory. Optimise them from your reviews.",
    textLabel: "FSRS parameters",
    badNumber: "Use numbers only, separated by commas.",
    badCount: "FSRS needs 17, 19 or 21 numbers, or leave this empty for the defaults.",
    info: "Leave empty to use the built-in defaults. Pasting parameters from another device is fine.",
  },
  ignoreBefore: {
    label: "Ignore reviews before",
    note: "Leave empty to use all reviews.",
    info: "Skip old reviews, for example from before you changed how you study.",
    invalid: "Enter a date as YYYY-MM-DD.",
    placeholder: "YYYY-MM-DD",
  },
  search: {
    label: "Optimisation search",
    note: "Only cards matching this search are used. Empty uses every card in this preset.",
    info: "For example, deck:Medicine -is:suspended.",
    placeholder: "deck:…",
  },
  optimize: "Optimise",
  evaluate: "Evaluate",
  cancel: "Cancel",
  cancelling: "Cancelling…",
  cancelled: "Cancelled. Nothing was changed.",
  failed: "That didn’t finish. Your options are unchanged.",
  progress: (label: string | null, current: number, total: number | null) => {
    const text = (label !== null ? PROGRESS[label] : undefined) ?? "Working…";
    return total === null
      ? text
      : `${text} ${current.toLocaleString("en")} of ${total.toLocaleString("en")}`;
  },
  result: {
    title: "Optimisation result",
    notEnough:
      "There aren’t enough reviews yet to improve on the defaults. Keep studying and try again later.",
    metric: "Fit",
    current: "Current",
    optimised: "Optimised",
    logLoss: "Log loss",
    rmse: "RMSE",
    lowerBetter:
      "Lower is better. Log loss and RMSE measure how far the predictions are from what you remembered.",
    items: (n: number) => `Trained on ${n.toLocaleString("en")} reviews.`,
    apply: "Use These Parameters",
    discard: "Discard",
    unavailable: "—",
  },
  evaluation: {
    title: "Evaluation",
    dismiss: "Dismiss",
  },
  reschedule: o(
    "Reschedule cards on change",
    "When you save, move due dates to match the new parameters or retention.",
    "Cards keep their review history. Only the next due date changes, and a review entry records the move. Leave this off to keep current due dates until each card is next reviewed.",
  ),
  rescheduling: "Rescheduling cards…",
  rescheduleFailed: "Your options were saved, but the cards couldn’t be rescheduled.",
  num: (n: number | null, digits = 3) => (n === null ? "—" : n.toFixed(digits)),
};
