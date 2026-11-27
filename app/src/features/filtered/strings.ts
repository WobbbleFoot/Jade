/** Labels for filtered decks and Custom Study (P12.02); i18n arrives with P15.05. */
import type { CramKind, FilteredSearchOrder } from "../../ipc/bindings";
import type { StudyKind } from "./model";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export const ORDER_LABELS: Record<FilteredSearchOrder, string> = {
  oldestReviewedFirst: "Oldest seen first",
  random: "Random",
  intervalsAscending: "Increasing intervals",
  intervalsDescending: "Decreasing intervals",
  lapses: "Most lapses",
  added: "Order added",
  due: "Order due",
  reverseAdded: "Latest added first",
  relativeOverdueness: "Relative overdueness",
  retrievabilityAscending: "Retrievability ascending",
  retrievabilityDescending: "Retrievability descending",
};

export const STRINGS = {
  cancel: "Cancel",
  sheet: {
    createTitle: "Create Filtered Deck",
    editTitle: "Edit Filtered Deck",
    description:
      "A filtered deck borrows cards that match a search, and returns them when it is emptied or deleted.",
    name: "Name",
    search: "Search",
    searchHint: "Which cards to pull in, for example is:due tag:verbs.",
    suggestions: "Search suggestions",
    limit: "Limit",
    cards: "cards",
    order: "Select by",
    second: "Enable second filter",
    secondTitle: "Second filter",
    reschedule: "Reschedule cards based on my answers in this deck",
    rescheduleHint: "Turn off to preview or cram without changing the schedule.",
    previewDelays: "Preview delays",
    again: "Again delay",
    hard: "Hard delay",
    good: "Good delay",
    minutes: "min",
    decrement: "Decrease",
    increment: "Increase",
    save: "Build",
    saveEdit: "Rebuild",
    saving: "Building…",
    saved: "Filtered deck built",
    saveFailed: "Couldn’t build the filtered deck",
    loadFailed: "Couldn’t load the filtered deck",
    matches: (n: number) =>
      `${n.toLocaleString("en-US")} ${plural(n, "card matches", "cards match")}`,
    counting: "Counting matches…",
    badSearch: "This search isn’t valid.",
    noMatchLimit: (limit: number, n: number) =>
      n > limit ? `Only the first ${limit.toLocaleString("en-US")} will be used.` : "",
    errors: {
      name: "Enter a name for the deck.",
      search: "Enter a search.",
      search2: "Enter a search for the second filter.",
      limit: "Enter a limit between 1 and 99,999.",
      limit2: "Enter a limit between 1 and 99,999.",
    },
  },
  actions: {
    edit: "Edit filtered deck…",
    rebuild: "Rebuild",
    empty: "Empty",
    rebuilt: (n: number) => `Rebuilt: ${n.toLocaleString("en-US")} ${plural(n, "card", "cards")}`,
    emptied: "Filtered deck emptied; cards returned home",
    undo: "Undo",
    failed: "That didn’t work. Try again.",
  },
  custom: {
    title: "Custom Study",
    description: "Study beyond today’s limits or build a temporary deck.",
    loadFailed: "Couldn’t load the Custom Study options",
    kinds: {
      newLimit: "Increase today’s new card limit",
      reviewLimit: "Increase today’s review card limit",
      forgot: "Review forgotten cards",
      ahead: "Review ahead",
      preview: "Preview new cards",
      cram: "Study by card state or tag",
    } satisfies Record<StudyKind, string>,
    available: (kind: StudyKind, n: number) =>
      kind === "newLimit"
        ? `${n.toLocaleString("en-US")} new cards available`
        : kind === "reviewLimit"
          ? `${n.toLocaleString("en-US")} reviews available`
          : "",
    amount: {
      newLimit: "Extra new cards today",
      reviewLimit: "Extra reviews today",
      forgot: "Forgotten in the last",
      ahead: "Review ahead by",
      preview: "Added in the last",
      cram: "Select up to",
    } satisfies Record<StudyKind, string>,
    unit: (kind: StudyKind, n: number) =>
      kind === "newLimit" || kind === "cram"
        ? plural(n, "card", "cards")
        : kind === "reviewLimit"
          ? plural(n, "review", "reviews")
          : plural(n, "day", "days"),
    cramKinds: {
      new: "New cards only",
      due: "Due cards only",
      review: "All review cards in random order",
      all: "All cards in random order (cram)",
    } satisfies Record<CramKind, string>,
    cramKind: "Cards",
    studyType: "What to study",
    include: "Include only cards with these tags",
    exclude: "Exclude cards with these tags",
    tagFilter: "Filter tags",
    noTags: "No tags",
    noTagMatch: "No tags match.",
    decrement: "Decrease",
    increment: "Increase",
    apply: "OK",
    applying: "Applying…",
    done: "Custom Study applied",
    failed: "Couldn’t apply Custom Study",
    emptyResult: "No cards matched, so no deck was built.",
  },
};
