/**
 * Every label the app frame shows (P10.08). Text lives in `i18n/locales/en/<feature>.json` (P15.05a);
 * keep the keys stable. Action titles come from the platform catalogue
 * (`platform/actions.json`), not from here.
 */
import { t } from "../i18n/ns/frame";

export const STRINGS = {
  sidebar: {
    label: t("frame.sidebar.label"),
    resize: t("frame.sidebar.resize"),
  },
  screens: {
    today: t("frame.screens.today"),
    decks: t("frame.screens.decks"),
    browse: t("frame.screens.browse"),
    stats: t("frame.screens.stats"),
    insights: t("frame.screens.insights"),
    study: t("frame.screens.study"),
    deck: t("frame.screens.deck"),
    notetypes: t("frame.screens.notetypes"),
    settings: t("frame.screens.settings"),
  },
  cardInfo: {
    title: t("frame.cardInfo.title"),
  },
  profiles: {
    title: t("frame.profiles.title"),
  },
  placeholders: {
    today: t("frame.placeholders.today"),
    decks: t("frame.placeholders.decks"),
    browse: t("frame.placeholders.browse"),
    stats: t("frame.placeholders.stats"),
    insights: t("frame.placeholders.insights"),
    study: t("frame.placeholders.study"),
    deck: t("frame.placeholders.deck"),
    notetypes: t("frame.placeholders.notetypes"),
    settings: t("frame.placeholders.settings"),
  },
  loading: t("frame.loading"),
  /** Edit › Undo / Redo naming the change (UNDO-MENU-LABEL): "Undo Answer Card". */
  menu: {
    undoAction: (action: string) => t("frame.menu.undoAction", { action }),
    redoAction: (action: string) => t("frame.menu.redoAction", { action }),
  },
  /** A secondary window won't undo or redo an answer (UNDO-MENU r2, R1). */
  undo: {
    answerFromMain: t("frame.undo.answerFromMain"),
    /** A toast's Undo after a newer change (UNDO-STEP). */
    notLatest: t("frame.undo.notLatest"),
  },
  /** What was typed here went with the collection that was closed. */
  notSaved: {
    title: t("frame.notSaved.title"),
    body: t("frame.notSaved.body"),
  },
  /** A screen that failed to open: its code didn't load, or it threw (SCREEN-ERROR-BOUNDARY). */
  screenError: {
    title: t("frame.screenError.title"),
    body: t("frame.screenError.body"),
    retry: t("frame.screenError.retry"),
  },
  toolbar: {
    label: t("frame.toolbar.label"),
    overflow: t("frame.toolbar.overflow"),
    back: t("frame.toolbar.back"),
    forward: t("frame.toolbar.forward"),
    toggleSidebar: t("frame.toolbar.toggleSidebar"),
    search: t("frame.toolbar.search"),
    add: t("frame.toolbar.add"),
    sync: t("frame.toolbar.sync"),
    menu: t("frame.toolbar.menu"),
  },
  palette: {
    title: t("frame.palette.title"),
    placeholder: t("frame.palette.placeholder"),
    results: t("frame.palette.results"),
    empty: t("frame.palette.empty"),
    emptyHint: t("frame.palette.emptyHint"),
    groups: {
      recent: t("frame.palette.groups.recent"),
      navigation: t("frame.palette.groups.navigation"),
      actions: t("frame.palette.groups.actions"),
    },
    openBrowseWindow: t("frame.palette.openBrowseWindow"),
  },
  toast: {
    region: t("frame.toast.region"),
    close: t("frame.toast.close"),
    deckOptionsFailed: t("frame.toast.deckOptionsFailed"),
    openDeckFirst: t("frame.toast.openDeckFirst"),
    unavailable: (title: string) => t("frame.toast.unavailable", { title }),
    closeFirst: (sheet: string, title: string) => t("frame.toast.closeFirst", { sheet, title }),
    /** What waits, when a link names a deck this collection doesn't have. */
    linkedDeck: t("frame.toast.linkedDeck"),
  },
  window: {
    placeholder: t("frame.window.placeholder"),
  },
  about: {
    version: (version: string) => t("frame.about.version", { version }),
    license: t("frame.about.license"),
    source: t("frame.about.source"),
    sourceLink: t("frame.about.sourceLink"),
    credits: t("frame.about.credits"),
    notices: t("frame.about.notices"),
    noticesHint: t("frame.about.noticesHint"),
    noticesEmpty: t("frame.about.noticesEmpty"),
    loading: t("frame.about.loading"),
    error: t("frame.about.error"),
    retry: t("frame.about.retry"),
  },
};
