/**
 * Every label the app frame shows (P10.08). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable. Action titles come from the
 * platform catalogue (`platform/actions.json`), not from here.
 */
export const STRINGS = {
  sidebar: {
    label: "Sidebar",
    resize: "Resize sidebar",
  },
  screens: {
    today: "Today",
    decks: "Decks",
    browse: "Browse",
    stats: "Statistics",
    study: "Study",
  },
  placeholders: {
    today: "Your reviews for today will appear here.",
    decks: "Your decks will appear here.",
    browse: "Search and edit your cards here.",
    stats: "Charts of your progress will appear here.",
    study: "Your study session will appear here.",
  },
  loading: "Loading…",
  toolbar: {
    label: "Toolbar",
    overflow: "More",
    back: "Back",
    forward: "Forward",
    toggleSidebar: "Toggle Sidebar",
    search: "Search",
    add: "Add",
    sync: "Sync",
    menu: "Menu",
  },
  palette: {
    title: "Command Palette",
    placeholder: "Search actions and screens",
    results: "Results",
    empty: "No matches",
    emptyHint: "Try a different word.",
    groups: {
      recent: "Recent",
      navigation: "Go To",
      actions: "Actions",
    },
    openBrowseWindow: "Open Browse in New Window",
  },
  toast: {
    region: "Notifications",
    close: "Dismiss",
    unavailable: (title: string) => `${title} isn't available yet.`,
  },
  window: {
    placeholder: "This window is coming soon.",
  },
} as const;
