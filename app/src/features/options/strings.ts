/**
 * Every label the deck options screen shows (P11.11). English only until i18n lands (P15.05),
 * which replaces this module with message lookups; keep the keys stable. Each option has a
 * label, a one-line footnote and a fuller `info` text for its ⓘ popover (DESIGN_SYSTEM §5.6).
 */

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export interface OptionText {
  label: string;
  note: string;
  info: string;
}

const o = (label: string, note: string, info: string): OptionText => ({ label, note, info });

export const STRINGS = {
  window: {
    title: (deck: string) => `Options for ${deck}`,
    loading: "Loading options…",
    errorTitle: "Options couldn’t be loaded",
    errorBody: "The deck may have been deleted, or the collection is busy.",
    retry: "Try Again",
    saveFailed: "Your changes couldn’t be saved. They’re still here, so you can try again.",
    sections: "Option sections",
  },
  preset: {
    label: "Preset",
    usedBy: (n: number) => `Used by ${n.toLocaleString("en")} ${plural(n, "deck", "decks")}`,
    save: "Save",
    actions: "Preset actions",
    add: "Add Preset…",
    clone: "Clone Preset…",
    rename: "Rename Preset…",
    remove: "Delete Preset…",
    saveSubdecks: "Save to All Subdecks",
    nameLabel: "Preset name",
    nameEmpty: "Enter a name.",
    addTitle: "Add Preset",
    cloneTitle: "Clone Preset",
    renameTitle: "Rename Preset",
    copyOf: (name: string) => `Copy of ${name}`,
    newName: "New Preset",
    confirm: { add: "Add", clone: "Clone", rename: "Rename" },
    cancel: "Cancel",
    removeTitle: (name: string) => `Delete “${name}”?`,
    removeBody: (n: number) =>
      n > 1
        ? `${n - 1} other ${plural(n - 1, "deck uses", "decks use")} this preset and will switch to Default.`
        : "Decks using it will switch to Default.",
    removeConfirm: "Delete Preset",
    defaultLocked: "The Default preset can’t be deleted.",
  },
  guard: {
    title: "Save changes to these options?",
    body: "If you don’t save, your changes will be lost.",
    save: "Save",
    discard: "Don’t Save",
    cancel: "Cancel",
    unsaved: "Unsaved changes",
  },
  info: (label: string) => `About ${label}`,
  sections: {
    limits: "Daily Limits",
    newCards: "New Cards",
    lapses: "Lapses",
    order: "Display Order",
    fsrs: "FSRS",
    burying: "Burying",
    audio: "Audio",
    timers: "Timers",
    autoAdvance: "Auto Advance",
    easyDays: "Easy Days",
    advanced: "Advanced",
  },
  limits: {
    scopes: "Limit applies to",
    preset: "Preset",
    deck: "This deck",
    today: "Today only",
    scopeNote: {
      preset: "Applies to every deck using this preset.",
      deck: "Overrides the preset for this deck only.",
      today: "Overrides the limits for this deck until tomorrow.",
    },
    todayUnavailable: "Today-only limits aren’t available in this version.",
    useOverride: "Override",
    newPerDay: o(
      "New cards/day",
      "The most new cards introduced in a day.",
      "Introducing many new cards at once makes reviews pile up a few days later. A steady number each day keeps the workload even.",
    ),
    reviewsPerDay: o(
      "Maximum reviews/day",
      "The most review cards shown in a day.",
      "If more reviews are due than this, the rest wait until tomorrow. A low limit can build a backlog when you add many new cards.",
    ),
  },
  newCards: {
    learnSteps: o(
      "Learning steps",
      "Delays between showings of a new card, e.g. 1m 10m 1d.",
      "Type delays separated by spaces, using s, m, h or d. Again goes back to the first step; Good moves to the next one. After the last step the card graduates.",
    ),
    graduatingInterval: o(
      "Graduating interval",
      "Days until the next review after the last learning step.",
      "When you press Good on the last learning step, the card's first review is scheduled this many days later.",
    ),
    easyInterval: o(
      "Easy interval",
      "Days until the next review when you press Easy on a new card.",
      "Easy skips the remaining learning steps and schedules the first review this many days later.",
    ),
    insertOrder: o(
      "Insertion order",
      "Where newly added cards go in the queue.",
      "Sequential shows cards in the order you added them. Random shuffles them as they're added.",
    ),
    insertOrders: { due: "Sequential (oldest first)", random: "Random" },
  },
  steps: {
    invalid: (token: string) => `“${token}” isn’t a valid step. Use numbers with s, m, h or d.`,
    preview: (steps: string, days: number) =>
      steps === ""
        ? `No learning steps: cards graduate straight to ${days} ${plural(days, "day", "days")}.`
        : `${steps} → graduates to ${days} ${plural(days, "day", "days")}`,
    relearnPreview: (steps: string) =>
      steps === "" ? "No relearning steps." : `${steps} → back to review`,
    tooLong: "A learning step is longer than the graduating interval.",
  },
  lapses: {
    relearnSteps: o(
      "Relearning steps",
      "Delays when you forget a review card.",
      "After you press Again on a review card it's shown again after these delays before going back to normal reviews.",
    ),
    minimumInterval: o(
      "Minimum interval",
      "The shortest review interval after a lapse, in days.",
      "After relearning, a forgotten card's interval is never shorter than this.",
    ),
    leechThreshold: o(
      "Leech threshold",
      "Lapses before a card is marked a leech.",
      "Cards you keep forgetting waste time. After this many lapses the card is tagged “leech”.",
    ),
    leechAction: o(
      "Leech action",
      "What happens to a leech.",
      "Tag Only adds the leech tag. Suspend Card also stops it from being shown until you unsuspend it.",
    ),
    leechActions: { suspend: "Suspend Card", tagOnly: "Tag Only" },
  },
  order: {
    gather: o(
      "New card gather order",
      "Which new cards are picked first.",
      "Decides which new cards from this deck and its subdecks are chosen for today.",
    ),
    gathers: {
      deck: "Deck",
      deckThenRandomNotes: "Deck, then random notes",
      lowestPosition: "Ascending position",
      highestPosition: "Descending position",
      randomNotes: "Random notes",
      randomCards: "Random cards",
    },
    sort: o(
      "New card sort order",
      "How the chosen new cards are ordered.",
      "Sorts the new cards picked for today, for example by card type or randomly.",
    ),
    sorts: {
      template: "Card type, then order gathered",
      noSort: "Order gathered",
      templateThenRandom: "Card type, then random",
      randomNoteThenTemplate: "Random note, then card type",
      randomCard: "Random",
    },
    newMix: o(
      "New/review order",
      "When new cards appear relative to reviews.",
      "Mix spreads new cards among reviews. You can also show them before or after all reviews.",
    ),
    interdayMix: o(
      "Interday learning/review order",
      "When multi-day learning cards appear relative to reviews.",
      "Applies to learning cards whose next step is a day or more away.",
    ),
    mixes: {
      mixWithReviews: "Mix with reviews",
      afterReviews: "After reviews",
      beforeReviews: "Before reviews",
    },
    review: o(
      "Review sort order",
      "The order review cards are shown in.",
      "Due date is the usual choice. Other orders help when catching up on a backlog.",
    ),
    reviews: {
      day: "Due date, then random",
      dayThenDeck: "Due date, then deck",
      deckThenDay: "Deck, then due date",
      intervalsAscending: "Ascending intervals",
      intervalsDescending: "Descending intervals",
      easeAscending: "Ascending ease",
      easeDescending: "Descending ease",
      relativeOverdueness: "Relative overdueness",
      random: "Random",
      added: "Order added",
      reverseAdded: "Reverse order added",
      retrievabilityAscending: "Ascending retrievability",
      retrievabilityDescending: "Descending retrievability",
    } as Record<string, string>,
  },
  fsrs: {
    retention: o(
      "Desired retention",
      "The chance you want of remembering a card when it's due.",
      "Higher retention means more reviews. More FSRS settings, workload preview and optimisation are in FSRS Options.",
    ),
  },
  burying: {
    buryNew: o(
      "Bury new siblings",
      "Hide other new cards of the same note until tomorrow.",
      "Siblings are cards made from the same note, such as front→back and back→front.",
    ),
    buryReviews: o(
      "Bury review siblings",
      "Hide other review cards of the same note until tomorrow.",
      "Seeing one side of a note helps you answer the other, so burying keeps reviews honest.",
    ),
    buryInterday: o(
      "Bury interday learning siblings",
      "Hide sibling learning cards due on another day until tomorrow.",
      "Applies to learning cards whose steps are a day or longer.",
    ),
  },
  audio: {
    disableAutoplay: o(
      "Don’t play audio automatically",
      "Audio plays only when you press Replay.",
      "Useful when studying in quiet places.",
    ),
    skipQuestion: o(
      "Skip question audio when replaying the answer",
      "Replay on the answer side plays only the answer’s audio.",
      "By default the answer side includes the question, so replay plays both.",
    ),
    waitForAudio: o(
      "Wait for audio",
      "Auto advance waits for audio to finish.",
      "When off, auto advance can move on while audio is still playing.",
    ),
  },
  timers: {
    cap: o(
      "Maximum answer seconds",
      "Longer answers are recorded as this many seconds.",
      "Stops a card you left on screen from distorting your statistics.",
    ),
    show: o(
      "Show answer timer",
      "Show how long you’ve spent on the current card.",
      "The timer appears on the review screen.",
    ),
    stop: o(
      "Stop timer on answer",
      "The timer pauses when the answer is shown.",
      "When off, the timer keeps counting while you read the answer.",
    ),
  },
  autoAdvance: {
    question: o(
      "Seconds to show question",
      "0 turns auto advance off for the question.",
      "After this many seconds the question action runs.",
    ),
    answer: o(
      "Seconds to show answer",
      "0 turns auto advance off for the answer.",
      "After this many seconds the answer action runs.",
    ),
    questionAction: o(
      "Question action",
      "What happens when the question time is up.",
      "Show the answer, or just remind you.",
    ),
    questionActions: { showAnswer: "Show Answer", showReminder: "Show Reminder" },
    answerAction: o(
      "Answer action",
      "What happens when the answer time is up.",
      "Bury the card, answer it automatically, or just remind you.",
    ),
    answerActions: {
      buryCard: "Bury Card",
      answerAgain: "Answer Again",
      answerGood: "Answer Good",
      answerHard: "Answer Hard",
      showReminder: "Show Reminder",
    },
  },
  easyDays: {
    intro: "Lower a day to schedule fewer reviews on it. Changes apply to future scheduling.",
    days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    level: (v: number) => (v >= 1 ? "Normal" : v <= 0 ? "Minimum" : `${Math.round(v * 100)}%`),
  },
  advanced: {
    maxInterval: o(
      "Maximum interval",
      "The longest review interval, in days.",
      "Cards are never scheduled further ahead than this.",
    ),
    initialEase: o(
      "Starting ease",
      "Ease given to new cards when they graduate (SM-2).",
      "Used only when FSRS is off. Ease controls how fast intervals grow.",
    ),
    easyBonus: o(
      "Easy bonus",
      "Extra multiplier when you press Easy (SM-2).",
      "Used only when FSRS is off.",
    ),
    intervalModifier: o(
      "Interval modifier",
      "Multiplier applied to every review interval (SM-2).",
      "Used only when FSRS is off. Values below 1 mean more frequent reviews.",
    ),
    hardInterval: o(
      "Hard interval",
      "Multiplier for the interval when you press Hard (SM-2).",
      "Used only when FSRS is off.",
    ),
    newInterval: o(
      "New interval",
      "Multiplier for the interval after a lapse (SM-2).",
      "Used only when FSRS is off. 0 restarts the card from the minimum interval.",
    ),
  },
  units: { days: "days", seconds: "s", percent: "%" },
  decrement: (label: string) => `Decrease ${label}`,
  increment: (label: string) => `Increase ${label}`,
} as const;
