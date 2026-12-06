/**
 * Every label the sync UI shows (P13.07). English only until i18n lands (P15.05), which replaces
 * this module with message lookups; keep the keys stable. Core reports progress phases as
 * `sync-*` labels (`sync_client::session::progress_labels`); `phaseLabel()` resolves them.
 */
import { t } from "../../i18n/ns/sync";
import type { FullSyncReason } from "../../ipc/bindings";

const PHASES: Readonly<Record<string, string>> = {
  "sync-meta": t("sync.PHASES.sync-meta"),
  "sync-graves": t("sync.PHASES.sync-graves"),
  "sync-small": t("sync.PHASES.sync-small"),
  "sync-download-chunk": t("sync.PHASES.sync-download-chunk"),
  "sync-upload-chunk": t("sync.PHASES.sync-upload-chunk"),
  "sync-sanity": t("sync.PHASES.sync-sanity"),
  "sync-finish": t("sync.PHASES.sync-finish"),
  "sync-full-upload": t("sync.PHASES.sync-full-upload"),
  "sync-full-download": t("sync.PHASES.sync-full-download"),
  "sync-media": t("sync.PHASES.sync-media"),
  // Media sync (`crates/core/src/media_sync`: MEDIA_SCAN_LABEL, MEDIA_DOWNLOAD_LABEL, MEDIA_UPLOAD_LABEL).
  "media-scan": t("sync.PHASES.media-scan"),
  "media-sync-download": t("sync.PHASES.media-sync-download"),
  "media-sync-upload": t("sync.PHASES.media-sync-upload"),
};

/** Resolves a core progress label; unknown labels fall back to a generic phrase, never a raw key. */
export function phaseLabel(label: string): string {
  return PHASES[label] ?? STRINGS.status.syncing;
}

const REASONS: Readonly<Record<FullSyncReason, string>> = {
  firstSync: t("sync.REASONS.firstSync"),
  schemaChanged: t("sync.REASONS.schemaChanged"),
  sanityFailed: t("sync.REASONS.sanityFailed"),
  serverReset: t("sync.REASONS.serverReset"),
};

export const STRINGS = {
  button: {
    idle: t("sync.button.idle"),
    syncing: t("sync.button.syncing"),
    error: t("sync.button.error"),
    needsFullSync: t("sync.button.needsFullSync"),
    signedOut: t("sync.button.signedOut"),
  },
  status: {
    idle: t("sync.status.idle"),
    syncing: t("sync.status.syncing"),
    error: t("sync.status.error"),
    needsFullSync: t("sync.status.needsFullSync"),
    signedOut: t("sync.status.signedOut"),
  },
  panel: {
    title: t("sync.panel.title"),
    intro: t("sync.panel.intro"),
    signedOutTitle: t("sync.panel.signedOutTitle"),
    signedOutBody: t("sync.panel.signedOutBody"),
    signIn: t("sync.panel.signIn"),
    signedInTitle: t("sync.panel.signedInTitle"),
    signedInAs: (user: string, server: string) => t("sync.panel.signedInAs", { user, server }),
    signedInUnknown: t("sync.panel.signedInUnknown"),
    signOut: t("sync.panel.signOut"),
    syncNow: t("sync.panel.syncNow"),
    cancel: t("sync.panel.cancel"),
    cancelled: t("sync.panel.cancelled"),
    done: t("sync.panel.done"),
    noChanges: t("sync.panel.noChanges"),
    signOutDone: t("sync.panel.signOutDone"),
    checking: t("sync.panel.checking"),
    progress: t("sync.panel.progress"),
    choose: t("sync.panel.choose"),
  },
  account: {
    title: t("sync.account.title"),
    description: t("sync.account.description"),
    server: t("sync.account.server"),
    serverHelp: t("sync.account.serverHelp"),
    serverPlaceholder: t("sync.account.serverPlaceholder"),
    username: t("sync.account.username"),
    password: t("sync.account.password"),
    submit: t("sync.account.submit"),
    createSubmit: t("sync.account.createSubmit"),
    mode: t("sync.account.mode"),
    modeSignIn: t("sync.account.modeSignIn"),
    modeCreate: t("sync.account.modeCreate"),
    createDescription: t("sync.account.createDescription"),
    cancel: t("sync.account.cancel"),
    required: t("sync.account.required"),
    badUrl: t("sync.account.badUrl"),
    insecure: t("sync.account.insecure"),
  },
  full: {
    title: t("sync.full.title"),
    reason: (r: FullSyncReason) => REASONS[r],
    intro: t("sync.full.intro"),
    group: t("sync.full.group"),
    upload: t("sync.full.upload"),
    uploadBody: t("sync.full.uploadBody"),
    download: t("sync.full.download"),
    downloadBody: t("sync.full.downloadBody"),
    cancel: t("sync.full.cancel"),
    continue: t("sync.full.continue"),
    compare: t("sync.full.compare"),
    loadingCompare: t("sync.full.loadingCompare"),
    thisDevice: t("sync.full.thisDevice"),
    server: t("sync.full.server"),
    counts: (notes: number, cards: number, reviews: number) =>
      t("sync.full.counts", { notes, cards, reviews }),
    lastSync: (when: string) => t("sync.full.lastSync", { when }),
    neverSynced: t("sync.full.neverSynced"),
    changed: (when: string) => t("sync.full.changed", { when }),
    summaryFailed: t("sync.full.summaryFailed"),
    confirmUploadTitle: t("sync.full.confirmUploadTitle"),
    confirmUploadBody: t("sync.full.confirmUploadBody"),
    confirmUploadAction: t("sync.full.confirmUploadAction"),
    confirmDownloadTitle: t("sync.full.confirmDownloadTitle"),
    confirmDownloadBody: t("sync.full.confirmDownloadBody"),
    confirmDownloadAction: t("sync.full.confirmDownloadAction"),
  },
  errors: {
    auth: {
      title: t("sync.errors.auth.title"),
      body: t("sync.errors.auth.body"),
      action: t("sync.errors.auth.action"),
    },
    network: {
      title: t("sync.errors.network.title"),
      body: t("sync.errors.network.body"),
    },
    serverTooOld: {
      title: t("sync.errors.serverTooOld.title"),
      body: t("sync.errors.serverTooOld.body"),
    },
    conflict: {
      title: t("sync.errors.conflict.title"),
      body: t("sync.errors.conflict.body"),
    },
    clockSkew: {
      title: t("sync.errors.clockSkew.title"),
      body: t("sync.errors.clockSkew.body"),
    },
    rateLimited: {
      title: t("sync.errors.rateLimited.title"),
      body: t("sync.errors.rateLimited.body"),
    },
    registrationClosed: {
      title: t("sync.errors.registrationClosed.title"),
      body: t("sync.errors.registrationClosed.body"),
    },
    weakPassword: {
      title: t("sync.errors.weakPassword.title"),
      body: t("sync.errors.weakPassword.body"),
    },
    other: {
      title: t("sync.errors.other.title"),
      body: t("sync.errors.other.body"),
    },
    retry: t("sync.errors.retry"),
  },
  toolbar: { label: t("sync.toolbar.label") },
  close: {
    title: t("sync.close.title"),
    body: t("sync.close.body"),
    fullBody: t("sync.close.fullBody"),
    closeNow: t("sync.close.closeNow"),
    confirmTitle: t("sync.close.confirmTitle"),
    confirmBody: t("sync.close.confirmBody"),
    confirmAction: t("sync.close.confirmAction"),
    keepWaiting: t("sync.close.keepWaiting"),
  },
} as const;
