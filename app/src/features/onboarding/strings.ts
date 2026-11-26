/** Onboarding labels (P11.17). English until i18n lands (P15.05); keep keys stable. */
export const STRINGS = {
  title: "Welcome to Athena",
  progress: (n: number, total: number) => `Step ${String(n)} of ${String(total)}`,
  slides: [
    {
      title: "Remember more, review less",
      body: "Spaced repetition shows you a card just before you would forget it. Easy cards come back rarely, hard ones more often.",
    },
    {
      title: "Answer honestly",
      body: "Read the front, recall the answer, reveal it, then say how it went: Again, Hard, Good or Easy. Press Space to reveal and 1 to 4 to answer.",
    },
    {
      title: "What the numbers mean",
      body: "On the Today screen, blue is new cards, orange is cards you are learning, and green is reviews that are due. Study a little every day and the numbers shrink.",
    },
  ],
  next: "Next",
  back: "Back",
  skip: "Skip",
  choose: {
    title: "How would you like to start?",
    body: "Everything stays on this computer. There are no accounts and no tracking; you can set up sync later in Settings if you want it.",
    import: "Import a deck",
    importHint: "Bring in an existing deck file (.apkg, .colpkg or .csv).",
    sample: "Try the sample deck",
    sampleHint: "Two small decks: world capitals, and a short guide to the shortcuts.",
    empty: "Start empty",
    emptyHint: "Begin with a blank collection and add your own cards.",
  },
  creating: "Creating the sample decks…",
  error: {
    title: "The sample deck could not be created",
    retry: "Try again",
  },
  toast: {
    sampleReady: "Sample decks added",
  },
} as const;
