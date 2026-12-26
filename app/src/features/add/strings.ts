/** Every label the Add window shows (P11.07). English only until i18n lands (P15.05). */

import { t } from "../../i18n/ns/add";

export const STRINGS = {
  title: t("add.title"),
  notetype: t("add.notetype"),
  notetypeFailed: t("add.notetypeFailed"),
  deck: t("add.deck"),
  noMatch: t("add.noMatch"),
  history: t("add.history"),
  historyEmpty: t("add.historyEmpty"),
  preview: t("add.preview"),
  hidePreview: t("add.hidePreview"),
  previewTitle: (n: number) => t("add.previewTitle", { n }),
  previewNone: t("add.previewNone"),
  previewFailed: t("add.previewFailed"),
  previewCards: t("add.previewCards"),
  previewCloze: (n: number) => t("add.previewCloze", { n }),
  previewFrame: (name: string) => t("add.previewFrame", { name }),
  add: t("add.add"),
  added: t("add.added"),
  undo: t("add.undo"),
  edit: t("add.edit"),
  addFailed: t("add.addFailed"),
  layoutChanged: t("add.layoutChanged"),
  browseFailed: t("add.browseFailed"),
  loading: t("add.loading"),
  loadFailed: t("add.loadFailed"),
  retry: t("add.retry"),
  leave: {
    title: t("add.leave.title"),
    body: t("add.leave.body"),
    discard: t("add.leave.discard"),
    keep: t("add.leave.keep"),
  },
  /** The draft of an Add that ended while it was opening it (QUIT-KEEPS). */
  kept: {
    title: t("add.kept.title"),
    body: t("add.kept.body"),
    open: t("add.kept.open"),
    discard: t("add.kept.discard"),
  },
  warnings: {
    empty: t("add.warnings.empty"),
    duplicate: t("add.warnings.duplicate"),
    showDuplicates: t("add.warnings.showDuplicates"),
    missingCloze: t("add.warnings.missingCloze"),
    notetypeNotCloze: t("add.warnings.notetypeNotCloze"),
    fieldNotCloze: t("add.warnings.fieldNotCloze"),
  },
} as const;
