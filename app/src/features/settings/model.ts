/**
 * Settings that have no typed `Preferences` field yet (DESIGN_SYSTEM §5.9) live in one JSON
 * config entry, `UI_PREFS_KEY`, synced with the collection. Pure helpers, unit-tested.
 */
import { availableLocales } from "../../i18n/locales";
import type { BackupLimits, Preferences } from "../../ipc/bindings";

export const UI_PREFS_KEY = "athenaUiPrefs";

export type PasteBehavior = "keepFormatting" | "plainText";
export type CardWidth = "narrow" | "default" | "wide";
export type StartupView = "home" | "lastDeck";

export interface UiPrefs {
  language: string;
  startupView: StartupView;
  showSidebar: boolean;
  showRemainingCounts: boolean;
  showIntervalLabels: boolean;
  twoButtonMode: boolean;
  cardWidth: CardWidth;
  /** Focus layout while studying (DESIGN_SYSTEM §5.3): sidebar folded, quiet toolbar. */
  studyFocus: boolean;
  showTimer: boolean;
  pasteBehavior: PasteBehavior;
  autoSyncOnOpenClose: boolean;
  syncMedia: boolean;
  developerTools: boolean;
}

export const DEFAULT_UI_PREFS: Readonly<UiPrefs> = {
  language: "en",
  startupView: "home",
  showSidebar: true,
  showRemainingCounts: true,
  showIntervalLabels: true,
  twoButtonMode: false,
  cardWidth: "default",
  studyFocus: true,
  showTimer: false,
  pasteBehavior: "keepFormatting",
  autoSyncOnOpenClose: true,
  syncMedia: true,
  developerTools: false,
};

const PASTE: readonly PasteBehavior[] = ["keepFormatting", "plainText"];
const WIDTHS: readonly CardWidth[] = ["narrow", "default", "wide"];
const STARTUP: readonly StartupView[] = ["home", "lastDeck"];
/** English, bundled translations, and (dev builds only) the `en-XA` pseudo-locale. */
export const LANGUAGES: readonly string[] = availableLocales();

function oneOf<T extends string>(allowed: readonly T[], v: unknown, fallback: T): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}
function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

/** Coerces stored JSON (any shape, any version) into valid UI prefs, field by field. */
export function sanitizeUiPrefs(input: unknown): UiPrefs {
  const raw: Record<string, unknown> =
    typeof input === "object" && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const d = DEFAULT_UI_PREFS;
  return {
    language: oneOf(LANGUAGES, raw["language"], d.language),
    startupView: oneOf(STARTUP, raw["startupView"], d.startupView),
    showSidebar: bool(raw["showSidebar"], d.showSidebar),
    showRemainingCounts: bool(raw["showRemainingCounts"], d.showRemainingCounts),
    showIntervalLabels: bool(raw["showIntervalLabels"], d.showIntervalLabels),
    twoButtonMode: bool(raw["twoButtonMode"], d.twoButtonMode),
    cardWidth: oneOf(WIDTHS, raw["cardWidth"], d.cardWidth),
    studyFocus: bool(raw["studyFocus"], d.studyFocus),
    showTimer: bool(raw["showTimer"], d.showTimer),
    pasteBehavior: oneOf(PASTE, raw["pasteBehavior"], d.pasteBehavior),
    autoSyncOnOpenClose: bool(raw["autoSyncOnOpenClose"], d.autoSyncOnOpenClose),
    syncMedia: bool(raw["syncMedia"], d.syncMedia),
    developerTools: bool(raw["developerTools"], d.developerTools),
  };
}

/** Numeric ranges the Settings steppers enforce (ANALYSIS §3.5). */
export const LIMITS = {
  rollover: { min: 0, max: 23 },
  learnAheadMins: { min: 0, max: 1440 },
  timeLimitMins: { min: 0, max: 1440 },
  backupCount: { min: 0, max: 999 },
  minimumIntervalMins: { min: 5, max: 1440 },
} as const;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));

/** Applies a patch to Preferences and clamps every numeric field into range. */
export function patchPreferences(
  prefs: Preferences,
  patch: Partial<Omit<Preferences, "backups">> & { backups?: Partial<BackupLimits> },
): Preferences {
  const next = { ...prefs, ...patch, backups: { ...prefs.backups, ...patch.backups } };
  const b = LIMITS.backupCount;
  return {
    ...next,
    rollover: clamp(next.rollover, LIMITS.rollover.min, LIMITS.rollover.max),
    learnAheadMins: clamp(
      next.learnAheadMins,
      LIMITS.learnAheadMins.min,
      LIMITS.learnAheadMins.max,
    ),
    timeLimitMins: clamp(next.timeLimitMins, LIMITS.timeLimitMins.min, LIMITS.timeLimitMins.max),
    backups: {
      daily: clamp(next.backups.daily, b.min, b.max),
      weekly: clamp(next.backups.weekly, b.min, b.max),
      monthly: clamp(next.backups.monthly, b.min, b.max),
      minimumIntervalMins: clamp(
        next.backups.minimumIntervalMins,
        LIMITS.minimumIntervalMins.min,
        LIMITS.minimumIntervalMins.max,
      ),
    },
  };
}
