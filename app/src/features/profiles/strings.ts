/** Labels for the Profiles and Backups window (P12.09). English only until P15.05; keep keys stable. */
import { t } from "../../i18n/ns/profiles";
import { formatBytes, formatDate } from "../settings/strings";
import type { Repairs } from "./restore";

export { formatBytes, formatDate };

export const STRINGS = {
  window: { tabs: t("profiles.window.tabs") },
  tabs: { profiles: t("profiles.tabs.profiles"), backups: t("profiles.tabs.backups") },
  common: {
    retry: t("profiles.common.retry"),
    cancel: t("profiles.common.cancel"),
    loadError: t("profiles.common.loadError"),
  },
  profiles: {
    intro: t("profiles.profiles.intro"),
    list: t("profiles.profiles.list"),
    empty: t("profiles.profiles.empty"),
    emptyBody: t("profiles.profiles.emptyBody"),
    open: t("profiles.profiles.open"),
    openNamed: (n: string) => t("profiles.profiles.openNamed", { n }),
    current: t("profiles.profiles.current"),
    lastOpened: (when: string) => t("profiles.profiles.lastOpened", { when }),
    neverOpened: t("profiles.profiles.neverOpened"),
    create: t("profiles.profiles.create"),
    createTitle: t("profiles.profiles.createTitle"),
    createConfirm: t("profiles.profiles.createConfirm"),
    rename: t("profiles.profiles.rename"),
    renameNamed: (n: string) => t("profiles.profiles.renameNamed", { n }),
    renameTitle: (n: string) => t("profiles.profiles.renameTitle", { n }),
    renameConfirm: t("profiles.profiles.renameConfirm"),
    name: t("profiles.profiles.name"),
    delete: t("profiles.profiles.delete"),
    deleteNamed: (n: string) => t("profiles.profiles.deleteNamed", { n }),
    deleteTitle: (n: string) => t("profiles.profiles.deleteTitle", { n }),
    deleteMessage: t("profiles.profiles.deleteMessage"),
    deleteConfirm: t("profiles.profiles.deleteConfirm"),
    deleteBlocked: t("profiles.profiles.deleteBlocked"),
    failedBlocked: t("profiles.profiles.failedBlocked"),
    switchFailed: t("profiles.profiles.switchFailed"),
    stillFails: (profile: string) => t("profiles.profiles.stillFails", { profile }),
    actionFailed: t("profiles.profiles.actionFailed"),
    errEmpty: t("profiles.profiles.errEmpty"),
    errChars: t("profiles.profiles.errChars"),
    errTaken: t("profiles.profiles.errTaken"),
    errLong: t("profiles.profiles.errLong"),
  },
  backups: {
    intro: t("profiles.backups.intro"),
    list: t("profiles.backups.list"),
    empty: t("profiles.backups.empty"),
    emptyBody: t("profiles.backups.emptyBody"),
    backupNow: t("profiles.backups.backupNow"),
    backedUp: t("profiles.backups.backedUp"),
    skipped: t("profiles.backups.skipped"),
    failed: t("profiles.backups.failed"),
    showFolder: t("profiles.backups.showFolder"),
    show: t("profiles.backups.show"),
    showFailed: t("profiles.backups.showFailed"),
    restore: t("profiles.backups.restore"),
    restoreNamed: (d: string) => t("profiles.backups.restoreNamed", { d }),
    restoreTitle: (d: string) => t("profiles.backups.restoreTitle", { d }),
    restoreMessage: (profile: string, d: string) =>
      t("profiles.backups.restoreMessage", { profile, d }),
    restoreConfirm: t("profiles.backups.restoreConfirm"),
    restored: t("profiles.backups.restored"),
    restoredInto: (profile: string, d: string) =>
      t("profiles.backups.restoredInto", { profile, d }),
    notOpened: (profile: string) => t("profiles.backups.notOpened", { profile }),
    restoredAnyway: (d: string) => t("profiles.backups.restoredAnyway", { d }),
    restoreFailed: t("profiles.backups.restoreFailed"),
    gone: t("profiles.backups.gone"),
    safetyFailed: t("profiles.backups.safetyFailed"),
    otherProfile: t("profiles.backups.otherProfile"),
    inUse: (profile: string) => t("profiles.backups.inUse", { profile }),
    changed: (profile: string) => t("profiles.backups.changed", { profile }),
    rawCopyKept: t("profiles.backups.rawCopyKept"),
    /** What a restore changed in the backup's data; nothing for an intact one. */
    repairs: ({ fixedValues, droppedOther }: Repairs): string[] => [
      ...(fixedValues > 0 ? [t("profiles.backups.fixedValues", { n: fixedValues })] : []),
      ...(droppedOther > 0 ? [t("profiles.backups.droppedExtra", { n: droppedOther })] : []),
    ],
  },
  /** The screen shown when a profile can't be opened (DAMAGED-WAY-OUT D; words: the designer's). */
  backupNotice: {
    title: t("profiles.backupNotice.title"),
    body: {
      data: t("profiles.backupNotice.data"),
      disk: t("profiles.backupNotice.disk"),
    },
    checkDatabase: t("profiles.backupNotice.checkDatabase"),
  },
  recovery: {
    title: (profile: string) => t("profiles.recovery.title", { profile }),
    inUseTitle: (profile: string) => t("profiles.recovery.inUseTitle", { profile }),
    newerTitle: (profile: string) => t("profiles.recovery.newerTitle", { profile }),
    body: {
      damaged: t("profiles.recovery.body.damaged"),
      missing: t("profiles.recovery.body.missing"),
      inUse: t("profiles.recovery.body.inUse"),
      newer: t("profiles.recovery.body.newer"),
      unreadable: t("profiles.recovery.body.unreadable"),
    },
    bodyNoBackups: {
      damaged: t("profiles.recovery.bodyNoBackups.damaged"),
      missing: t("profiles.recovery.bodyNoBackups.missing"),
    },
    bodyBackupsUnreadable: {
      damaged: t("profiles.recovery.bodyBackupsUnreadable.damaged"),
      missing: t("profiles.recovery.bodyBackupsUnreadable.missing"),
    },
    ways: {
      restore: t("profiles.recovery.ways.restore"),
      tryAgain: t("profiles.common.retry"),
      openAnother: t("profiles.recovery.ways.openAnother"),
      showFolder: t("profiles.recovery.ways.showFolder"),
    },
    stillFails: t("profiles.recovery.stillFails"),
    opensAgain: (profile: string) => t("profiles.recovery.opensAgain", { profile }),
    noFileToCopy: t("profiles.recovery.noFileToCopy"),
    copyKept: t("profiles.recovery.copyKept"),
    restoreTitle: t("profiles.recovery.restoreTitle"),
    confirmDamaged: (profile: string, d: string) =>
      t("profiles.recovery.confirmDamaged", { profile, d }),
    confirmMissing: (profile: string, d: string) =>
      t("profiles.recovery.confirmMissing", { profile, d }),
    confirm: t("profiles.recovery.confirm"),
    working: {
      copying: t("profiles.recovery.working.copying"),
      restoring: t("profiles.recovery.working.restoring"),
    },
    copyFailed: t("profiles.recovery.copyFailed"),
    restoreFailed: (more: boolean) =>
      more ? t("profiles.recovery.restoreFailedMore") : t("profiles.recovery.restoreFailed"),
  },
} as const;
