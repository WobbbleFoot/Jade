/**
 * Every label the Settings window shows (P11.15). English only until i18n lands (P15.05), which
 * replaces this module with message lookups; keep the keys stable.
 */

import { currentLocale } from "../../i18n";
import { t } from "../../i18n/ns/settings";
import {
  availableLocales,
  BIDI_PSEUDO_LOCALE,
  PSEUDO_LOCALE,
  SOURCE_LOCALE,
} from "../../i18n/locales";

/** Language list labels: English and the pseudo-language from the catalogue, others in their own language. */
function languageNames(): Record<string, string> {
  const names: Record<string, string> = {};
  for (const code of availableLocales()) {
    names[code] =
      code === SOURCE_LOCALE
        ? t("settings.general.languages.en")
        : code === PSEUDO_LOCALE
          ? t("settings.general.languages.en-XA")
          : code === BIDI_PSEUDO_LOCALE
            ? t("settings.general.languages.ar-XB")
            : (new Intl.DisplayNames(code, { type: "language" }).of(code) ?? code);
  }
  return names;
}

/** One fixed decimal in the active locale ("4.5", "4,5"). */
const oneDecimal = (n: number): string =>
  new Intl.NumberFormat(currentLocale(), {
    numberingSystem: "latn",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(n);

export const STRINGS = {
  window: { tabs: t("settings.window.tabs"), title: t("settings.window.title") },
  tabs: {
    general: t("settings.tabs.general"),
    study: t("settings.tabs.study"),
    editing: t("settings.tabs.editing"),
    appearance: t("settings.tabs.appearance"),
    sync: t("settings.tabs.sync"),
    backups: t("settings.tabs.backups"),
    plugins: t("settings.tabs.plugins"),
    advanced: t("settings.tabs.advanced"),
  },
  common: {
    loading: t("settings.common.loading"),
    errorTitle: t("settings.common.errorTitle"),
    errorBody: t("settings.common.errorBody"),
    retry: t("settings.common.retry"),
    saveFailed: t("settings.common.saveFailed"),
    saving: t("settings.common.saving"),
    saved: t("settings.common.saved"),
    minutes: t("settings.common.minutes"),
    decrement: (label: string) => t("settings.common.decrement", { label }),
    /** The ⓘ's name beside a setting or a group (AW-SETTINGS). */
    about: (name: string) => t("settings.common.about", { name }),
    increment: (label: string) => t("settings.common.increment", { label }),
  },
  general: {
    sectionApp: t("settings.general.sectionApp"),
    language: t("settings.general.language"),
    languageNote: t("settings.general.languageNote"),
    languages: languageNames(),
    startup: t("settings.general.startup"),
    startupHome: t("settings.general.startupHome"),
    startupLastDeck: t("settings.general.startupLastDeck"),
    sidebar: t("settings.general.sidebar"),
  },
  study: {
    sectionDay: t("settings.study.sectionDay"),
    rollover: t("settings.study.rollover"),
    rolloverNote: t("settings.study.rolloverNote"),
    hour: (h: number) => t("settings.study.hour", { h: String(h).padStart(2, "0") }),
    learnAhead: t("settings.study.learnAhead"),
    learnAheadNote: t("settings.study.learnAheadNote"),
    timeLimit: t("settings.study.timeLimit"),
    timeLimitNote: t("settings.study.timeLimitNote"),
    sectionReview: t("settings.study.sectionReview"),
    remaining: t("settings.study.remaining"),
    intervals: t("settings.study.intervals"),
    twoButton: t("settings.study.twoButton"),
    timer: t("settings.study.timer"),
    focus: t("settings.study.focus"),
    focusNote: t("settings.study.focusNote"),
    mailLinks: t("settings.study.mailLinks"),
    cardWidth: t("settings.study.cardWidth"),
    widthNarrow: t("settings.study.widthNarrow"),
    widthDefault: t("settings.study.widthDefault"),
    widthWide: t("settings.study.widthWide"),
  },
  editing: {
    sectionPaste: t("settings.editing.sectionPaste"),
    paste: t("settings.editing.paste"),
    pasteKeep: t("settings.editing.pasteKeep"),
    pastePlain: t("settings.editing.pastePlain"),
    pasteNote: t("settings.editing.pasteNote"),
    sectionAdding: t("settings.editing.sectionAdding"),
    addToCurrent: t("settings.editing.addToCurrent"),
    addToCurrentNote: t("settings.editing.addToCurrentNote"),
    sectionBrowsing: t("settings.editing.sectionBrowsing"),
    ignoreAccents: t("settings.editing.ignoreAccents"),
  },
  appearance: {
    sectionTheme: t("settings.appearance.sectionTheme"),
    scheme: t("settings.appearance.scheme"),
    system: t("settings.appearance.system"),
    light: t("settings.appearance.light"),
    dark: t("settings.appearance.dark"),
    accent: t("settings.appearance.accent"),
    accents: {
      glaukos: t("settings.appearance.accents.glaukos"),
      blue: t("settings.appearance.accents.blue"),
      purple: t("settings.appearance.accents.purple"),
      pink: t("settings.appearance.accents.pink"),
      red: t("settings.appearance.accents.red"),
      orange: t("settings.appearance.accents.orange"),
      yellow: t("settings.appearance.accents.yellow"),
      green: t("settings.appearance.accents.green"),
      graphite: t("settings.appearance.accents.graphite"),
    },
    theme: t("settings.appearance.theme"),
    /** Built-in theme names; "default" is the product's own name (`{appName}`). */
    themes: {
      default: t("settings.appearance.themes.default"),
      "deep-jade": t("settings.appearance.themes.deep-jade"),
      graphite: t("settings.appearance.themes.graphite"),
      paper: t("settings.appearance.themes.paper"),
    },
    /** "Jade Light", "Deep Jade Dark": one string per scheme so a translator can reorder. */
    themeLight: (theme: string) => t("settings.appearance.themeLight", { theme }),
    themeDark: (theme: string) => t("settings.appearance.themeDark", { theme }),
    textSize: t("settings.appearance.textSize"),
    sizes: {
      small: t("settings.appearance.sizes.small"),
      default: t("settings.appearance.sizes.default"),
      large: t("settings.appearance.sizes.large"),
      xlarge: t("settings.appearance.sizes.xlarge"),
    },
    sectionAccess: t("settings.appearance.sectionAccess"),
    reduceMotion: t("settings.appearance.reduceMotion"),
    reduceTransparency: t("settings.appearance.reduceTransparency"),
    increaseContrast: t("settings.appearance.increaseContrast"),
    toggleSystem: t("settings.appearance.toggleSystem"),
    toggleOn: t("settings.appearance.toggleOn"),
    toggleOff: t("settings.appearance.toggleOff"),
    accessNote: t("settings.appearance.accessNote"),
    reset: t("settings.appearance.reset"),
    sectionCustom: t("settings.appearance.sectionCustom"),
    customEmpty: t("settings.appearance.customEmpty"),
    importTheme: t("settings.appearance.importTheme"),
    exportTheme: t("settings.appearance.exportTheme"),
    importFailed: t("settings.appearance.importFailed"),
    imported: (name: string) => t("settings.appearance.imported", { name }),
    contrastTitle: (n: number) => t("settings.appearance.contrastTitle", { n }),
    contrastBody: t("settings.appearance.contrastBody"),
    contrastRow: (pair: string, ratio: number, required: number) =>
      t("settings.appearance.contrastRow", {
        pair,
        ratio: oneDecimal(ratio),
        required: oneDecimal(required),
      }),
  },
  insights: {
    section: t("settings.insights.section"),
    enabled: t("settings.insights.enabled"),
    enabledNote: t("settings.insights.enabledNote"),
    offReason: t("settings.insights.offReason"),
    loadFailed: t("settings.insights.loadFailed"),
    mapTheme: t("settings.insights.mapTheme"),
    mapThemeNote: t("settings.insights.mapThemeNote"),
    mapThemeLastAnswer: t("settings.insights.mapTheme.lastAnswer"),
    mapThemeRatio: t("settings.insights.mapTheme.ratio"),
    statRows: t("settings.insights.statRows"),
    statRowsNote: t("settings.insights.statRowsNote"),
    statRowsNoneShown: t("settings.insights.statRowsNoneShown"),
    rows: {
      lastReviewed: t("settings.insights.row.lastReviewed"),
      fsrsState: t("settings.insights.row.fsrsState"),
      rightStreak: t("settings.insights.row.rightStreak"),
      lapses: t("settings.insights.row.lapses"),
      avgTime: t("settings.insights.row.avgTime"),
    },
    moveUp: (label: string) => t("settings.insights.moveUp", { label }),
    moveDown: (label: string) => t("settings.insights.moveDown", { label }),
    moved: (label: string, pos: number, total: number) =>
      t("settings.insights.moved", { label, pos, total }),
    streak: t("settings.insights.streak"),
  },
  sync: {
    title: t("settings.sync.title"),
    body: t("settings.sync.body"),
    sectionOptions: t("settings.sync.sectionOptions"),
    auto: t("settings.sync.auto"),
    media: t("settings.sync.media"),
  },
  backups: {
    sectionSchedule: t("settings.backups.sectionSchedule"),
    interval: t("settings.backups.interval"),
    sectionKeep: t("settings.backups.sectionKeep"),
    daily: t("settings.backups.daily"),
    weekly: t("settings.backups.weekly"),
    monthly: t("settings.backups.monthly"),
    keepNote: t("settings.backups.keepNote"),
    sectionList: t("settings.backups.sectionList"),
    empty: t("settings.backups.empty"),
    emptyBody: t("settings.backups.emptyBody"),
    backupNow: t("settings.backups.backupNow"),
    backedUp: t("settings.backups.backedUp"),
    skipped: t("settings.backups.skipped"),
    failed: t("settings.backups.failed"),
    listError: t("settings.backups.listError"),
    restoreNote: t("settings.backups.restoreNote"),
  },
  advanced: {
    sectionScheduler: t("settings.advanced.sectionScheduler"),
    fsrs: t("settings.advanced.fsrs"),
    fsrsNote: t("settings.advanced.fsrsNote"),
    loadBalancer: t("settings.advanced.loadBalancer"),
    loadBalancerNote: t("settings.advanced.loadBalancerNote"),
    sectionLimits: t("settings.advanced.sectionLimits"),
    ignoreReviewLimit: t("settings.advanced.ignoreReviewLimit"),
    parentLimits: t("settings.advanced.parentLimits"),
    parentLimitsNote: t("settings.advanced.parentLimitsNote"),
  },
} as const;

/** Formats a byte size for the backups list. */
export function formatBytes(bytes: number, locale = currentLocale()): string {
  const units = ["B", "KB", "MB", "GB"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  const n = new Intl.NumberFormat(locale, {
    numberingSystem: "latn",
    maximumFractionDigits: unit === 0 ? 0 : 1,
  });
  return t("settings.bytes", { n: n.format(value), unit: units[unit] ?? "B" });
}

export function formatDate(secs: number, locale = currentLocale()): string {
  return new Intl.DateTimeFormat(locale, {
    numberingSystem: "latn",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(secs * 1000));
}
