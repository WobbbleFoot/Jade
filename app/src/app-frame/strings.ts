/**
 * Every label the app frame shows (P10.08). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable. Action titles come from the
 * platform catalogue (`platform/actions.json`), not from here.
 */
import { APP_NAME } from "../config/brand";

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
    about: `About ${APP_NAME}`,
  },
  placeholders: {
    today: "Your reviews for today will appear here.",
    decks: "Your decks will appear here.",
    browse: "Search and edit your cards here.",
    stats: "Charts of your progress will appear here.",
  },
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
  },
  about: {
    version: "Version",
    core: "Core",
    platform: "Platform",
    loading: "Loading…",
    error: (message: string) => `Could not reach the app core: ${message}`,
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
