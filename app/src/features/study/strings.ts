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
  /** Reviewer title when "Study All" covers the whole collection. */
  allDecks: "All decks",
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
  /** P11.05: the ••• menu, action toasts and the timer. */
  menu: {
    label: "More actions",
    edit: "Edit Note",
    flag: "Flag",
    mark: "Mark Note",
    buryCard: "Bury Card",
    buryNote: "Bury Note",
    suspendCard: "Suspend Card",
    suspendNote: "Suspend Note",
    cardInfo: "Card Info",
    replay: "Replay Audio",
    record: "Record Own Voice",
    options: "Deck Options…",
    deleteNote: "Delete Note",
    undo: "Undo",
    redo: "Redo",
  },
  flags: {
    none: "No flag",
    red: "Red",
    orange: "Orange",
    green: "Green",
    blue: "Blue",
    pink: "Pink",
    turquoise: "Turquoise",
    purple: "Purple",
  },
  actions: {
    buriedCard: "Card buried until tomorrow",
    buriedNote: "Note buried until tomorrow",
    suspendedCard: "Card suspended",
    suspendedNote: "Note suspended",
    flagged: (colour: string) => `Flagged ${colour.toLowerCase()}`,
    flagCleared: "Flag removed",
    marked: "Note marked",
    unmarked: "Mark removed",
    deletedNote: "Note deleted",
    undid: (what: string) => `Undid ${what}`,
    redid: (what: string) => `Redid ${what}`,
    undo: "Undo",
    failed: "That didn’t work. The card is unchanged; try again.",
    nothingToUndo: "Nothing to undo",
    notYet: (what: string) => `${what} isn’t available yet`,
    noVoice: (lang: string) =>
      `No voice is installed for ${lang}. Install one in your system settings to hear this card.`,
  },
  ops: {
    answerCard: "Answer",
    bury: "Bury",
    suspend: "Suspend",
    setFlag: "Flag",
    toggleMark: "Mark",
    removeNotes: "Delete Note",
    updateNote: "Edit Note",
    default: "last change",
  },
  timer: { label: "Time on this card" },
  /** P11.05b: modes. */
  modes: {
    remindQuestion: "Still thinking? Show the answer when you're ready.",
    remindAnswer: "Choose how well you remembered this card.",
    timeUpTitle: "Time's up",
    timeUpBody: (cards: number, minutes: number) =>
      `You studied ${n(cards)} ${cards === 1 ? "card" : "cards"} in ${n(minutes)} ${minutes === 1 ? "minute" : "minutes"}. Keep going or stop here.`,
    continue: "Continue",
    end: "End Session",
    leech:
      "This card is a leech: you keep forgetting it. Consider rewording it or splitting it into simpler cards.",
    autoAdvanceOn: "Auto-advance",
  },
  units: {
    seconds: (amount: number) => `${n(amount)}s`,
    minutes: (amount: number) => `${n(amount)}m`,
    hours: (amount: number) => `${n(amount)}h`,
    days: (amount: number) => `${n(amount)}d`,
    months: (amount: number) => `${n(amount)}mo`,
    years: (amount: number) => `${n(amount)}y`,
  },
} as const;
