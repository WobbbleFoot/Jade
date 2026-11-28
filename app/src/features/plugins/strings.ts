/**
 * Every label of the Plugins tab (P14.01b). English only until i18n lands (P15.05); keep the
 * keys stable. Permission texts are plain language: what the plugin could do, not API names.
 */
import type { Permission } from "../../plugins/capabilities";

/** Keyed by the full permission table: a missing entry is a compile error. */
export const PERMISSION_TEXT: Readonly<Record<Permission, string>> = {
  "search:read": "Search your collection and see which notes and cards match",
  "cards:read": "Read card details such as deck, interval, ease and number of reviews",
  "notes:read": "Read the text of your notes and their tags",
  "tags:write": "Add and remove tags on your notes (you can undo it)",
  "notes:write": "Change the text of your notes (you can undo it)",
  "reviewer:hooks":
    "Be told when you see a question or answer and when you pick a grade, without changing it",
  "editor:toolbar": "Add buttons to the note editor",
  "decklist:menu": "Add items to the deck menu",
  "cardframe:css": "Change how your cards look",
  "cardframe:js": "Run its own code next to your cards, where it can read what the cards show",
};

export const STRINGS = {
  title: "Plugins",
  details: "Details",
  intro:
    "Plugins add features to Athena. Each one runs in its own sealed box: it cannot use the internet or your files, only the abilities you allow below.",
  install: "Install from file…",
  loading: "Loading plugins",
  emptyTitle: "No plugins installed",
  emptyBody: "Install a .athenaplugin file to add features. Only install plugins you trust.",
  errorTitle: "Something went wrong",
  errorBody: "The plugin could not be installed or changed. Nothing was changed.",
  retry: "Try again",
  enabledLabel: (name: string) => `Turn on ${name}`,
  needsApproval: "Needs your approval",
  highRisk: "High risk",
  versionLabel: (v: string) => `Version ${v}`,
  byAuthor: (a: string) => `by ${a}`,
  review: "Review permissions",
  remove: "Remove",
  removeTitle: (name: string) => `Remove ${name}?`,
  removeBody: "The plugin and its settings are deleted. Your cards and notes are not affected.",
  removeConfirm: "Remove plugin",
  cancel: "Cancel",
  installedToast: (name: string) => `${name} installed`,
  removedToast: (name: string) => `${name} removed`,
  disabledToast: (reason: string) => `A plugin was switched off: ${reason}`,
  prompt: {
    installTitle: (name: string) => `Install ${name}?`,
    updateTitle: (name: string, from: string, to: string) =>
      `Update ${name} from ${from} to ${to}?`,
    reapproveTitle: (name: string) => `Allow ${name}?`,
    intro: "This plugin asks to be allowed to:",
    newHeading: "New in this version",
    allowedHeading: "Already allowed",
    highRiskNote: "High risk: only allow this if you trust the author.",
    noPermissions: "This plugin asks for no abilities.",
    allow: "Allow and install",
    allowOnly: "Allow",
  },
} as const;
