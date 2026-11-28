/**
 * Every label of the Plugins tab (P14.01b). English only until i18n lands (P15.05); keep the
 * keys stable. Permission texts are plain language: what the plugin could do, not API names.
 */
import { t } from "../../i18n/ns/plugins";
import type { Permission } from "../../plugins/capabilities";

/** Keyed by the full permission table: a missing entry is a compile error. */
export const PERMISSION_TEXT: Readonly<Record<Permission, string>> = {
  "search:read": t("plugins.PERMISSION_TEXT.search:read"),
  "cards:read": t("plugins.PERMISSION_TEXT.cards:read"),
  "notes:read": t("plugins.PERMISSION_TEXT.notes:read"),
  "tags:write": t("plugins.PERMISSION_TEXT.tags:write"),
  "notes:write": t("plugins.PERMISSION_TEXT.notes:write"),
  "reviewer:hooks": t("plugins.PERMISSION_TEXT.reviewer:hooks"),
  "editor:toolbar": t("plugins.PERMISSION_TEXT.editor:toolbar"),
  "decklist:menu": t("plugins.PERMISSION_TEXT.decklist:menu"),
  "cardframe:css": t("plugins.PERMISSION_TEXT.cardframe:css"),
  "cardframe:js": t("plugins.PERMISSION_TEXT.cardframe:js"),
};

export const STRINGS = {
  title: t("plugins.title"),
  details: t("plugins.details"),
  intro: t("plugins.intro"),
  install: t("plugins.install"),
  loading: t("plugins.loading"),
  emptyTitle: t("plugins.emptyTitle"),
  emptyBody: t("plugins.emptyBody"),
  errorTitle: t("plugins.errorTitle"),
  errorBody: t("plugins.errorBody"),
  retry: t("plugins.retry"),
  enabledLabel: (name: string) => t("plugins.enabledLabel", { name }),
  needsApproval: t("plugins.needsApproval"),
  highRisk: t("plugins.highRisk"),
  versionLabel: (v: string) => t("plugins.versionLabel", { v }),
  byAuthor: (a: string) => t("plugins.byAuthor", { a }),
  review: t("plugins.review"),
  remove: t("plugins.remove"),
  removeTitle: (name: string) => t("plugins.removeTitle", { name }),
  removeBody: t("plugins.removeBody"),
  removeConfirm: t("plugins.removeConfirm"),
  cancel: t("plugins.cancel"),
  installedToast: (name: string) => t("plugins.installedToast", { name }),
  removedToast: (name: string) => t("plugins.removedToast", { name }),
  disabledToast: (reason: string) => t("plugins.disabledToast", { reason }),
  prompt: {
    installTitle: (name: string) => t("plugins.prompt.installTitle", { name }),
    updateTitle: (name: string, from: string, to: string) =>
      t("plugins.prompt.updateTitle", { name, from, to }),
    reapproveTitle: (name: string) => t("plugins.prompt.reapproveTitle", { name }),
    intro: t("plugins.prompt.intro"),
    newHeading: t("plugins.prompt.newHeading"),
    allowedHeading: t("plugins.prompt.allowedHeading"),
    highRiskNote: t("plugins.prompt.highRiskNote"),
    noPermissions: t("plugins.prompt.noPermissions"),
    allow: t("plugins.prompt.allow"),
    allowOnly: t("plugins.prompt.allowOnly"),
  },
} as const;
