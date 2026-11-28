/**
 * Every label the Settings window shows (P11.15). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable.
 */

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export const STRINGS = {
  window: { tabs: "Settings sections", title: "Settings" },
  tabs: {
    general: "General",
    study: "Study",
    editing: "Editing",
    appearance: "Appearance",
    sync: "Sync",
    backups: "Backups",
    plugins: "Plugins",
    advanced: "Advanced",
  },
  common: {
    loading: "Loading settings…",
    errorTitle: "Settings couldn’t be loaded",
    errorBody: "Your collection may be busy. Try again in a moment.",
    retry: "Try Again",
    saveFailed: "That change couldn’t be saved, so it was undone.",
    saving: "Saving…",
    saved: "Saved",
    minutes: "min",
    decrement: (label: string) => `Decrease ${label}`,
    increment: (label: string) => `Increase ${label}`,
  },
  general: {
    sectionApp: "App",
    language: "Language",
    languageNote: "More languages are coming.",
    languages: { en: "English" } as Record<string, string>,
    startup: "On launch, show",
    startupHome: "Decks",
    startupLastDeck: "Last studied deck",
    sidebar: "Show sidebar",
  },
  study: {
    sectionDay: "Day",
    rollover: "Next day starts at",
    rolloverNote: "Cards due “today” become available at this hour.",
    hour: (h: number) => `${String(h).padStart(2, "0")}:00`,
    learnAhead: "Show learning cards early by",
    learnAheadNote:
      "If nothing else is due, cards you are still learning are shown up to this many minutes early.",
    timeLimit: "Session time limit",
    timeLimitNote: "Stop the session after this many minutes. 0 turns it off.",
    sectionReview: "Reviewing",
    remaining: "Show remaining card counts",
    intervals: "Show next review time above answer buttons",
    twoButton: "Two answer buttons (Again / Good)",
    timer: "Show answer timer",
    cardWidth: "Card width",
    widthNarrow: "Narrow",
    widthDefault: "Default",
    widthWide: "Wide",
  },
  editing: {
    sectionPaste: "Pasting",
    paste: "When pasting",
    pasteKeep: "Keep basic formatting",
    pastePlain: "Paste as plain text",
    pasteNote: "Hold Shift while pasting to do the opposite.",
    sectionAdding: "Adding",
    addToCurrent: "Add cards to the current deck",
    addToCurrentNote: "Off: new cards go to the deck last used with their note type.",
  },
  appearance: {
    sectionTheme: "Theme",
    scheme: "Appearance",
    system: "System",
    light: "Light",
    dark: "Dark",
    accent: "Accent colour",
    accents: {
      blue: "Blue",
      purple: "Purple",
      pink: "Pink",
      red: "Red",
      orange: "Orange",
      yellow: "Yellow",
      green: "Green",
      graphite: "Graphite",
    },
    textSize: "Text size",
    sizes: { small: "Small", default: "Default", large: "Large", xlarge: "Extra Large" },
    sectionAccess: "Accessibility",
    reduceMotion: "Reduce motion",
    reduceTransparency: "Reduce transparency",
    increaseContrast: "Increase contrast",
    toggleSystem: "Use System Setting",
    toggleOn: "On",
    toggleOff: "Off",
    accessNote: "“Use System Setting” follows your operating system.",
    reset: "Reset Appearance",
    sectionCustom: "Custom themes",
    customUnavailable: "Custom themes will be available in a later update.",
    customEmpty: "No custom themes yet. Import a theme file to add one.",
    importTheme: "Import Theme…",
    exportTheme: "Export",
    importFailed: "That file isn’t a valid theme.",
    imported: (name: string) => `Imported “${name}”.`,
    contrastTitle: (n: number) => `${n} colour ${plural(n, "pair has", "pairs have")} low contrast`,
    contrastBody: "Some text may be hard to read. The theme was imported anyway.",
    contrastRow: (pair: string, ratio: number, required: number) =>
      `${pair}: ${ratio.toFixed(1)}:1 (needs ${required.toFixed(1)}:1)`,
  },
  sync: {
    title: "Sync is coming soon",
    body: "Sign in to sync your collection across devices once sync is available.",
    sectionOptions: "Options",
    auto: "Sync when opening and closing",
    media: "Sync media",
  },
  backups: {
    sectionSchedule: "Automatic backups",
    interval: "Minimum time between backups",
    sectionKeep: "Keep",
    daily: "Daily backups",
    weekly: "Weekly backups",
    monthly: "Monthly backups",
    keepNote: "Older backups beyond these counts are deleted automatically.",
    sectionList: "Recent backups",
    empty: "No backups yet",
    emptyBody: "A backup is made automatically while you use the app.",
    backupNow: "Back Up Now",
    backedUp: "Backup created.",
    skipped: "No changes since the last backup.",
    failed: "The backup couldn’t be created.",
    listError: "Backups couldn’t be listed.",
    restoreNote: "To restore a backup, use Switch Profile › Restore from Backup.",
  },
  advanced: {
    sectionScheduler: "Scheduler",
    fsrs: "FSRS",
    fsrsNote: "Schedules reviews from a model of your memory. Tune it per preset in Deck Options.",
    loadBalancer: "Load balancer",
    loadBalancerNote: "Spreads reviews evenly across days.",
    sectionLimits: "Daily limits",
    ignoreReviewLimit: "New cards ignore the review limit",
    parentLimits: "Apply all parent limits",
    parentLimitsNote: "Limits of every parent deck apply when studying a subdeck.",
    sectionDev: "Developer",
    devTools: "Developer tools",
  },
} as const;

/** Formats a byte size for the backups list. */
export function formatBytes(bytes: number, locale = "en"): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  const n = new Intl.NumberFormat(locale, { maximumFractionDigits: unit === 0 ? 0 : 1 });
  return `${n.format(value)} ${units[unit] ?? "B"}`;
}

export function formatDate(secs: number, locale = "en"): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(secs * 1000),
  );
}
