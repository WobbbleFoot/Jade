/**
 * Gallery section ids, in registry order. A plain list (no React) so the Playwright specs can
 * import it; gallery.test.tsx keeps it equal to the registry.
 */
export const SECTION_IDS = [
  "button",
  "icon-button",
  "toggle",
  "checkbox",
  "radio",
  "segmented",
  "badge",
  "kbd",
  "tooltip",
  "progress",
  "empty-state",
  "text-field",
  "search-field",
  "select",
  "stepper-slider",
  "color-picker",
  "form",
  "overlays",
  "dialog-open",
  "sheet-open",
  "alert-open",
  "popover-open",
  "menu-open",
  "toast",
  "tabs",
  "disclosure",
  "toolbar",
  "sidebar",
  "split-view",
  "table",
  "bar-chart",
  "line-chart",
  "donut-chart",
  "heatmap",
  "retention-table",
  "frame",
  "about",
  "frame-preview",
  "motion-lab",
  "maintenance",
  "maintenance-tags",
  "maintenance-media-worst",
  "maintenance-error",
] as const;

/**
 * Galleries of feature modules that may not be in the tree yet (FRAME-WIRE-3). Each one is
 * registered when `features/<dir>/gallery.tsx` exists (see feature-sections.ts) and its ids then
 * follow `SECTION_IDS` in this order. Update the ids here when a feature adds or renames entries.
 */
export const FEATURE_GALLERIES = [
  {
    dir: "home",
    exportName: "HOME_SECTIONS",
    ids: ["today", "today-done", "today-empty", "today-worst", "today-loading", "today-error"],
  },
  {
    dir: "deck",
    exportName: "DECK_SECTIONS",
    ids: [
      "deck-overview",
      "deck-done",
      "deck-done-learning",
      "deck-done-limits",
      "deck-worst",
      "deck-loading",
      "deck-error",
    ],
  },
  {
    dir: "study",
    exportName: "STUDY_GALLERY_SECTIONS",
    ids: [
      "study-reviewer",
      "study-reviewer-answer",
      "study-reviewer-worst",
      "study-reviewer-done",
      "study-reviewer-error",
      "study-parts",
    ],
  },
  {
    dir: "browser",
    exportName: "BROWSER_SECTIONS",
    ids: ["browser", "browser-200k", "browser-empty", "browser-invalid"],
  },
  {
    dir: "add",
    exportName: "ADD_SECTIONS",
    ids: ["add-window", "add-window-loading", "add-window-error"],
  },
  {
    dir: "editor",
    exportName: "EDITOR_SECTIONS",
    ids: ["note-editor", "note-editor-worst", "note-editor-empty"],
  },
  {
    dir: "options",
    exportName: "OPTIONS_SECTIONS",
    ids: ["deck-options", "deck-options-worst", "deck-options-loading", "deck-options-error"],
  },
  {
    dir: "settings",
    exportName: "SETTINGS_SECTIONS",
    ids: [
      "settings",
      "settings-study",
      "settings-appearance",
      "settings-backups-worst",
      "settings-advanced",
      "settings-loading",
      "settings-error",
    ],
  },
  {
    dir: "stats",
    exportName: "STATS_SECTIONS",
    ids: ["stats", "stats-worst", "stats-empty", "stats-error"],
  },
  {
    dir: "card-info",
    exportName: "CARD_INFO_SECTIONS",
    ids: [
      "card-info",
      "card-info-new",
      "card-info-worst",
      "card-info-empty",
      "card-info-loading",
      "card-info-error",
    ],
  },
  {
    dir: "notetypes",
    exportName: "NOTETYPES_SECTIONS",
    ids: ["notetypes", "notetypes-worst", "notetypes-error"],
  },
  {
    dir: "import",
    exportName: "IMPORT_SECTIONS",
    ids: [
      "import-pick",
      "import-apkg",
      "import-csv",
      "import-colpkg",
      "import-worst",
      "import-error",
      "export-notes",
      "export-collection",
      "import-sheet",
    ],
  },
  {
    dir: "filtered",
    exportName: "FILTERED_SECTIONS",
    ids: [
      "filtered-create",
      "filtered-edit-preview",
      "filtered-loading",
      "filtered-error",
      "custom-study",
      "custom-study-error",
    ],
  },
] as const;
